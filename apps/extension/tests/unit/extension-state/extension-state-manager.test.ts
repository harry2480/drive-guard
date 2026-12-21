import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/src/errors/app-error';
import type { BadgeAction } from '@/src/extension-state/extension-badge';
import {
	createExtensionStateManager,
	EXTENSION_STATE_EVENTS,
} from '@/src/extension-state/extension-state-manager';
import type { LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { LogPersistenceEvent, LogPersistenceStatus } from '@/src/logging/resilient-log-sink';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import type { LocalDataMigration } from '@/src/storage/local-schema-migration';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import { createTestKeyValueStorage, createTestStorageLog } from '../helpers/storage-test-setup';

const createFakeAction = () => {
	const texts: string[] = [];
	const action = {
		setBadgeText: vi.fn<BadgeAction['setBadgeText']>(({ text }) => {
			texts.push(text);
			return Promise.resolve();
		}),
		setBadgeBackgroundColor: vi.fn<BadgeAction['setBadgeBackgroundColor']>(() => Promise.resolve()),
	};
	return { action, texts };
};

const setup = (
	options: {
		storage?: KeyValueStorage;
		currentVersion?: number;
		migrations?: readonly LocalDataMigration[];
	} = {},
) => {
	const { sink, storageLog } = createTestStorageLog();
	const settingsStore = createSettingsStore({
		storage: options.storage ?? createTestKeyValueStorage(),
		storageLog,
		...(options.currentVersion === undefined ? {} : { currentVersion: options.currentVersion }),
		...(options.migrations === undefined ? {} : { migrations: options.migrations }),
	});
	const { action, texts } = createFakeAction();
	const manager = createExtensionStateManager({
		settingsStore,
		badge: action,
		logger: storageLog.logger,
	});
	const changeLogs = () =>
		sink.entries.filter((entry) => entry.event === EXTENSION_STATE_EVENTS.changed);
	return { sink, manager, action, texts, changeLogs };
};

const status: LogPersistenceStatus = {
	health: 'DEGRADED',
	bufferedCount: 1,
	bufferedBytes: 100,
	droppedCount: 0,
	lastFailureReason: 'RETRY_EXHAUSTED',
	lastFailureAt: 0,
	rotationFailureCount: 0,
	notificationFailureCount: 0,
};

const failed = (extensionState: 'DEGRADED' | 'ERROR'): LogPersistenceEvent => ({
	type: 'LOG_PERSISTENCE_FAILED',
	extensionState,
	errorCode: 'LOG_PERSIST_FAILED',
	reason: extensionState === 'DEGRADED' ? 'RETRY_EXHAUSTED' : 'STORAGE_UNAVAILABLE',
	status,
});

const recovered: LogPersistenceEvent = {
	type: 'LOG_PERSISTENCE_RECOVERED',
	status: { ...status, health: 'HEALTHY', bufferedCount: 0, bufferedBytes: 0 },
};

const storeSetupCompleted = () =>
	fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, setupStatus: 'COMPLETED' });

describe('createExtensionStateManager', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('初期化前は INITIALIZING', () => {
		const { manager } = setup();
		expect(manager.getState()).toBe('INITIALIZING');
	});

	describe('initialize', () => {
		it('初回起動では INITIALIZING（...）を表示してから SETUP_REQUIRED（SET）にする（AC-082）', async () => {
			const { manager, texts, changeLogs } = setup();
			expect(await manager.initialize()).toBe('SETUP_REQUIRED');
			expect(texts).toEqual(['...', 'SET']);
			expect((await fakeBrowser.storage.local.get('extensionState')).extensionState).toBe(
				'SETUP_REQUIRED',
			);
			expect(changeLogs()).toHaveLength(1);
			expect(changeLogs()[0]).toMatchObject({
				level: 'INFO',
				category: 'SYSTEM',
				result: 'SUCCESS',
				context: { previousState: 'INITIALIZING', state: 'SETUP_REQUIRED', cause: 'INITIALIZE' },
			});
		});

		it('セットアップ完了済みなら ACTIVE（ON）にする', async () => {
			await storeSetupCompleted();
			const { manager, texts } = setup();
			expect(await manager.initialize()).toBe('ACTIVE');
			expect(texts).toEqual(['...', 'ON']);
		});

		it('設定を読み込めない場合は ERROR（ERR）にし、失敗を記録する（Fail Closed）', async () => {
			await storeSetupCompleted();
			const { manager, texts, sink, changeLogs } = setup({
				storage: createTestKeyValueStorage({
					getAll: () => Promise.reject(new Error('storage unavailable')),
				}),
			});
			expect(await manager.initialize()).toBe('ERROR');
			expect(texts).toEqual(['...', 'ERR']);
			expect(sink.entries.some((e) => e.event === EXTENSION_STATE_EVENTS.initializeFailed)).toBe(
				true,
			);
			expect(changeLogs()[0]).toMatchObject({
				level: 'ERROR',
				context: { state: 'ERROR', issueSource: 'SETTINGS_STORAGE' },
			});
			expect(manager.getSnapshot().issues).toEqual([
				expect.objectContaining({ source: 'SETTINGS_STORAGE', severity: 'ERROR' }),
			]);
		});

		it('スキーマ移行に失敗した場合は ERROR にする', async () => {
			await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, setupStatus: 'COMPLETED' });
			const { manager } = setup({
				currentVersion: 2,
				migrations: [
					{
						fromVersion: 1,
						description: '失敗する移行',
						migrate: () => {
							throw new Error('broken');
						},
					},
				],
			});
			expect(await manager.initialize()).toBe('ERROR');
			expect(manager.getSnapshot().issues[0]).toMatchObject({ errorCode: 'MIGRATION_FAILED' });
		});
	});

	describe('updateSetupStatus', () => {
		it('セットアップ完了で SETUP_REQUIRED から ACTIVE にし、保存する', async () => {
			const { manager, texts } = setup();
			await manager.initialize();
			expect(await manager.updateSetupStatus('IN_PROGRESS')).toBe('SETUP_REQUIRED');
			expect(await manager.updateSetupStatus('COMPLETED')).toBe('ACTIVE');
			expect(texts).toEqual(['...', 'SET', 'ON']);
			expect(await fakeBrowser.storage.local.get(['setupStatus', 'extensionState'])).toEqual({
				setupStatus: 'COMPLETED',
				extensionState: 'ACTIVE',
			});
		});

		it('保存に失敗した場合は ACTIVE にせず reject する', async () => {
			const storage = createTestKeyValueStorage();
			const { manager, sink } = setup({ storage });
			await manager.initialize();
			storage.set = () => Promise.reject(new Error('write failed'));
			await expect(manager.updateSetupStatus('COMPLETED')).rejects.toBeInstanceOf(AppError);
			expect(manager.getState()).toBe('SETUP_REQUIRED');
			expect(sink.entries.some((e) => e.event === EXTENSION_STATE_EVENTS.setupStatusFailed)).toBe(
				true,
			);
		});
	});

	describe('applyStoredSetupStatus（初期セットアップ画面による保存、#54）', () => {
		it('画面が保存した COMPLETED を保存し直さずに反映し、ACTIVE にする', async () => {
			const storage = createTestKeyValueStorage();
			const set = vi.spyOn(storage, 'set');
			const { manager, texts, changeLogs } = setup({ storage });
			await manager.initialize();
			set.mockClear();
			expect(await manager.applyStoredSetupStatus('IN_PROGRESS')).toBe('SETUP_REQUIRED');
			expect(await manager.applyStoredSetupStatus('COMPLETED')).toBe('ACTIVE');
			expect(texts).toEqual(['...', 'SET', 'ON']);
			// 保存するのは拡張機能の状態だけで、初期セットアップ状態は書き戻さない
			expect(set.mock.calls.flatMap(([items]) => Object.keys(items))).toEqual(['extensionState']);
			expect(changeLogs().at(-1)).toMatchObject({
				context: { state: 'ACTIVE', cause: 'SETUP_STATUS_CHANGED', setupStatus: 'COMPLETED' },
			});
		});

		it('不正な値（null）は設定の異常として ERROR にし、ACTIVE にしない（Fail Closed）', async () => {
			await storeSetupCompleted();
			const { manager } = setup();
			expect(await manager.initialize()).toBe('ACTIVE');
			expect(await manager.applyStoredSetupStatus(null)).toBe('ERROR');
			expect(manager.getSnapshot().issues).toEqual([
				expect.objectContaining({
					source: 'SETTINGS_STORAGE',
					errorCode: 'STORAGE_READ_FAILED',
					reason: 'SETUP_STATUS_INVALID',
				}),
			]);
		});
	});

	describe('ログ保存失敗のイベント（#28）', () => {
		it('DEGRADED・ERROR に遷移し、復旧イベントまで維持する', async () => {
			await storeSetupCompleted();
			const { manager, texts, changeLogs } = setup();
			await manager.initialize();

			manager.handleLogPersistenceEvent(failed('DEGRADED'));
			await manager.whenIdle();
			expect(manager.getState()).toBe('DEGRADED');

			// 原因が解消するまでは、他の状態変化があっても異常の表示を維持する
			expect(await manager.updateSetupStatus('COMPLETED')).toBe('DEGRADED');

			manager.handleLogPersistenceEvent(failed('ERROR'));
			await manager.whenIdle();
			expect(manager.getState()).toBe('ERROR');

			manager.handleLogPersistenceEvent(recovered);
			await manager.whenIdle();
			expect(manager.getState()).toBe('ACTIVE');

			expect(texts).toEqual(['...', 'ON', 'WARN', 'ERR', 'ON']);
			expect(manager.getSnapshot().logFailureCount).toBe(0);
			expect(changeLogs().map((e) => [e.level, e.context.state])).toEqual([
				['INFO', 'ACTIVE'],
				['WARN', 'DEGRADED'],
				['ERROR', 'ERROR'],
				['INFO', 'ACTIVE'],
			]);
			expect(changeLogs()[1]).toMatchObject({
				context: {
					cause: 'ISSUE_REPORTED',
					issueErrorCode: 'LOG_PERSIST_FAILED',
					issueSource: 'LOG_PERSISTENCE',
					reason: 'RETRY_EXHAUSTED',
				},
			});
			expect((await fakeBrowser.storage.local.get('extensionState')).extensionState).toBe('ACTIVE');
		});

		it('同じ原因の通知が続いても状態変更は1回だけ記録する', async () => {
			await storeSetupCompleted();
			const { manager, changeLogs } = setup();
			await manager.initialize();
			manager.handleLogPersistenceEvent(failed('DEGRADED'));
			manager.handleLogPersistenceEvent(failed('DEGRADED'));
			await manager.whenIdle();
			expect(changeLogs().filter((e) => e.context.state === 'DEGRADED')).toHaveLength(1);
		});

		it('未登録の発生元の解消は状態を変えない', async () => {
			await storeSetupCompleted();
			const { manager, changeLogs } = setup();
			await manager.initialize();
			expect(await manager.resolveIssue('LOG_PERSISTENCE')).toBe('ACTIVE');
			expect(changeLogs()).toHaveLength(1);
		});

		it('セットアップ未完了の異常解消後は SETUP_REQUIRED に戻り、ACTIVE にしない', async () => {
			const { manager } = setup();
			await manager.initialize();
			await manager.reportIssue({
				source: 'LOG_PERSISTENCE',
				severity: 'DEGRADED',
				errorCode: 'LOG_PERSIST_FAILED',
				reason: null,
			});
			expect(await manager.resolveIssue('LOG_PERSISTENCE')).toBe('SETUP_REQUIRED');
		});
	});

	describe('onIssuesChanged（通知管理への連携、#62）', () => {
		it('異常の登録・置き換え・解消のたびに一覧を渡し、状態が変わらない場合も呼ぶ', async () => {
			await storeSetupCompleted();
			const { storageLog } = createTestStorageLog();
			const { action } = createFakeAction();
			const received: string[][] = [];
			const manager = createExtensionStateManager({
				settingsStore: createSettingsStore({ storage: createTestKeyValueStorage(), storageLog }),
				badge: action,
				logger: storageLog.logger,
				onIssuesChanged: (issues) => received.push(issues.map((i) => `${i.source}:${i.severity}`)),
			});
			await manager.initialize();
			await manager.reportIssue({
				source: 'ERROR_NOTIFICATION',
				severity: 'ERROR',
				errorCode: 'STORAGE_WRITE_FAILED',
				reason: 'ERROR',
			});
			expect(manager.getState()).toBe('ERROR');
			await manager.reportIssue({
				source: 'LOG_PERSISTENCE',
				severity: 'DEGRADED',
				errorCode: 'LOG_PERSIST_FAILED',
				reason: 'RETRY_EXHAUSTED',
			});
			// 解消済み・未登録の発生元の解消は一覧が変わらないため呼ばない
			await manager.resolveIssue('SETTINGS_STORAGE');
			await manager.resolveIssue('ERROR_NOTIFICATION');
			expect(manager.getState()).toBe('DEGRADED');
			expect(received).toEqual([
				['ERROR_NOTIFICATION:ERROR'],
				['ERROR_NOTIFICATION:ERROR', 'LOG_PERSISTENCE:DEGRADED'],
				['LOG_PERSISTENCE:DEGRADED'],
			]);
		});
	});

	describe('表示・保存・記録の失敗', () => {
		it('バッジの更新に失敗しても状態は更新し、失敗を記録する', async () => {
			const { manager, action, sink } = setup();
			action.setBadgeText.mockRejectedValue(new Error('action unavailable'));
			expect(await manager.initialize()).toBe('SETUP_REQUIRED');
			expect(
				sink.entries.filter((e) => e.event === EXTENSION_STATE_EVENTS.badgeFailed),
			).not.toHaveLength(0);
		});

		it('状態の保存に失敗しても表示は更新し、失敗を記録する', async () => {
			const storage = createTestKeyValueStorage();
			const { manager, sink, texts } = setup({ storage });
			await manager.initialize();
			storage.set = () => Promise.reject(new Error('write failed'));
			await manager.reportIssue({
				source: 'LOG_PERSISTENCE',
				severity: 'ERROR',
				errorCode: 'LOG_PERSIST_FAILED',
				reason: null,
			});
			expect(texts.at(-1)).toBe('ERR');
			expect(sink.entries.some((e) => e.event === EXTENSION_STATE_EVENTS.persistFailed)).toBe(true);
		});

		it('ログの記録に失敗しても reject せず、失敗回数を残す', async () => {
			const failingSink: LogSink = { write: () => Promise.reject(new Error('log failed')) };
			const { storageLog } = createTestStorageLog();
			const { action, texts } = createFakeAction();
			const manager = createExtensionStateManager({
				settingsStore: createSettingsStore({
					storage: createTestKeyValueStorage(),
					storageLog,
				}),
				badge: action,
				logger: createLogger({
					module: 'extension-state',
					sink: failingSink,
					extensionVersion: '0.0.0',
					now: () => 0,
					generateId: () => crypto.randomUUID(),
				}),
			});
			await manager.initialize();
			await manager.reportIssue({
				source: 'LOG_PERSISTENCE',
				severity: 'ERROR',
				errorCode: 'LOG_PERSIST_FAILED',
				reason: 'STORAGE_UNAVAILABLE',
			});
			expect(manager.getState()).toBe('ERROR');
			expect(texts.at(-1)).toBe('ERR');
			expect(manager.getSnapshot().logFailureCount).toBeGreaterThan(0);
		});
	});
});
