import 'fake-indexeddb/auto';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionIssue } from '@/src/extension-state/derive-extension-state';
import type { BadgeAction } from '@/src/extension-state/extension-badge';
import {
	createLogPersistenceEventRelay,
	type LocalStorageChangeEvent,
	startExtensionState,
	subscribeSetupStatusChanges,
} from '@/src/extension-state/start-extension-state';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase } from '@/src/logging/log-database';
import { createLogger } from '@/src/logging/logger';
import {
	type LogPersistenceEvent,
	type LogPersistenceStatus,
	ResilientLogSink,
} from '@/src/logging/resilient-log-sink';
import { createTestKeyValueStorage } from '../helpers/storage-test-setup';

let dbCount = 0;

/** background.ts と同じく、1つの ResilientLogSink を共有して組み立てる */
const start = (
	onIssuesChanged?: (issues: readonly ExtensionIssue[]) => void,
	localStorageChanges?: LocalStorageChangeEvent,
) => {
	const texts: string[] = [];
	const action: BadgeAction = {
		setBadgeText: vi.fn(({ text }: { text: string }) => {
			texts.push(text);
			return Promise.resolve();
		}),
		setBadgeBackgroundColor: vi.fn(() => Promise.resolve()),
	};
	const logDatabase = createLogDatabase(`drive-guard-logs-state-test-${++dbCount}`);
	const relay = createLogPersistenceEventRelay();
	const sink = new ResilientLogSink({
		primary: new IndexedDbLogStore(logDatabase),
		now: () => 0,
		onEvent: relay.onEvent,
	});
	const createModuleLogger = (module: string) =>
		createLogger({
			module,
			sink,
			extensionVersion: '0.0.0',
			now: () => Date.parse('2026-01-01T00:00:00.000Z'),
			generateId: () => crypto.randomUUID(),
		});
	const started = startExtensionState({
		action,
		storage: createTestKeyValueStorage(),
		createLogger: createModuleLogger,
		relay,
		...(onIssuesChanged === undefined ? {} : { onIssuesChanged }),
		...(localStorageChanges === undefined ? {} : { localStorageChanges }),
	});
	return { ...started, texts, logDatabase, createModuleLogger };
};

const status: LogPersistenceStatus = {
	health: 'ERROR',
	bufferedCount: 1,
	bufferedBytes: 100,
	droppedCount: 0,
	lastFailureReason: 'STORAGE_UNAVAILABLE',
	lastFailureAt: 0,
	rotationFailureCount: 0,
	notificationFailureCount: 0,
};

describe('startExtensionState', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('起動時に INITIALIZING を表示し、初回は SETUP_REQUIRED にして状態変更を共有のログ DB に保存する', async () => {
		const { manager, ready, texts, logDatabase } = start();
		await ready;
		expect(manager.getState()).toBe('SETUP_REQUIRED');
		expect(texts).toEqual(['...', 'SET']);
		const logs = await logDatabase.logs.toArray();
		expect(logs.map((entry) => entry.event)).toContain('extension_state.changed');
		expect(logs.map((entry) => entry.module)).toContain('extension-state');
	});

	it('共有の ResilientLogSink の保存失敗イベントを状態管理に渡し、異常を表示する', async () => {
		const { manager, ready, texts, logDatabase, createModuleLogger } = start();
		await ready;
		logDatabase.close();
		await expect(
			createModuleLogger('test').log({
				level: 'INFO',
				category: 'SYSTEM',
				event: 'test.event',
				message: 'テスト',
				result: 'SUCCESS',
			}),
		).rejects.toThrow();
		await manager.whenIdle();
		expect(manager.getState()).toMatch(/^(DEGRADED|ERROR)$/);
		expect(texts.at(-1)).toMatch(/^(WARN|ERR)$/);
	});
});

describe('startExtensionState の onIssuesChanged（#62）', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('異常の一覧の変化を通知管理に渡す', async () => {
		const received: (readonly ExtensionIssue[])[] = [];
		const { manager, ready } = start((issues) => received.push(issues));
		await ready;
		await manager.reportIssue({
			source: 'ERROR_NOTIFICATION',
			severity: 'ERROR',
			errorCode: 'UNKNOWN_ERROR',
			reason: 'FATAL',
		});
		expect(received).toEqual([[expect.objectContaining({ source: 'ERROR_NOTIFICATION' })]]);
	});
});

describe('初期セットアップ状態の変更通知（#54）', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('初期セットアップ画面が chrome.storage.local に保存した COMPLETED を反映して ACTIVE にする', async () => {
		const { manager, ready, texts } = start(undefined, fakeBrowser.storage.local.onChanged);
		await ready;
		await fakeBrowser.storage.local.set({ setupStatus: 'IN_PROGRESS' });
		await manager.whenIdle();
		expect(manager.getState()).toBe('SETUP_REQUIRED');
		await fakeBrowser.storage.local.set({ setupStatus: 'COMPLETED' });
		await manager.whenIdle();
		expect(manager.getState()).toBe('ACTIVE');
		expect(texts).toEqual(['...', 'SET', 'ON']);
	});

	it('初期セットアップ状態以外のキーの変更は無視し、不正な値は null として渡す', () => {
		let listener: ((changes: Record<string, unknown>) => void) | null = null;
		const event: LocalStorageChangeEvent = {
			addListener: (registered) => {
				listener = registered;
			},
		};
		const target = { applyStoredSetupStatus: vi.fn(() => Promise.resolve('ERROR' as const)) };
		subscribeSetupStatusChanges(event, target);
		const emit = (changes: Record<string, unknown>) => {
			if (listener === null) throw new Error('listener が登録されていません');
			listener(changes);
		};

		emit({ extensionState: { newValue: 'ACTIVE' } });
		expect(target.applyStoredSetupStatus).not.toHaveBeenCalled();

		emit({ setupStatus: { oldValue: 'IN_PROGRESS', newValue: 'COMPLETED' } });
		emit({ setupStatus: { newValue: 'DONE' } });
		emit({ setupStatus: { oldValue: 'COMPLETED' } });
		expect(target.applyStoredSetupStatus.mock.calls).toEqual([['COMPLETED'], [null], [null]]);
	});
});

describe('createLogPersistenceEventRelay', () => {
	it('接続前に届いたイベントを保持し、接続時に届いた順に渡す', () => {
		const relay = createLogPersistenceEventRelay();
		const failed: LogPersistenceEvent = {
			type: 'LOG_PERSISTENCE_FAILED',
			extensionState: 'ERROR',
			errorCode: 'LOG_PERSIST_FAILED',
			reason: 'STORAGE_UNAVAILABLE',
			status,
		};
		const recovered: LogPersistenceEvent = { type: 'LOG_PERSISTENCE_RECOVERED', status };
		relay.onEvent(failed);
		relay.onEvent(recovered);
		const handleLogPersistenceEvent = vi.fn();
		relay.connect({ handleLogPersistenceEvent });
		expect(handleLogPersistenceEvent.mock.calls).toEqual([[failed], [recovered]]);

		relay.onEvent(failed);
		expect(handleLogPersistenceEvent).toHaveBeenCalledTimes(3);
	});
});
