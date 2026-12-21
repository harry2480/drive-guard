import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BadgeAction } from '@/src/extension-state/extension-badge';
import { createExtensionStateManager } from '@/src/extension-state/extension-state-manager';
import { InMemoryLogSink, type LogSink } from '@/src/logging/log-sink';
import { createLogger, type Logger } from '@/src/logging/logger';
import {
	createNotificationCenter,
	type NotificationEvent,
} from '@/src/notifications/notification-center';
import { NOTIFICATIONS_MODULE } from '@/src/notifications/notification-policy';
import {
	createNotificationService,
	createNotifyingLogSink,
	NOTIFICATION_EVENTS,
} from '@/src/notifications/notification-service';
import {
	ACTIVE_NOTIFICATIONS_KEY,
	createNotificationStore,
	type NotificationStore,
} from '@/src/notifications/notification-store';
import type { ActiveNotification } from '@/src/schemas/active-notification';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import { logEntry, uuid } from '../helpers/log-entry-fixture';
import { createTestKeyValueStorage, createTestStorageLog } from '../helpers/storage-test-setup';

const WINDOW = 10 * 60 * 1000;
const RETENTION = 60 * 60 * 1000;

/** chrome.storage.session の代わりにするインメモリの KeyValueStorage */
const createMemoryStorage = (initial: Record<string, unknown> = {}) => {
	const data: Record<string, unknown> = { ...initial };
	const storage: KeyValueStorage = {
		get: (keys) =>
			Promise.resolve(
				Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]])),
			),
		getAll: () => Promise.resolve({ ...data }),
		set: (items) => {
			Object.assign(data, items);
			return Promise.resolve();
		},
		remove: (keys) => {
			for (const key of keys) delete data[key];
			return Promise.resolve();
		},
	};
	return { storage, data };
};

const createFakeAction = () => {
	const texts: string[] = [];
	const action: BadgeAction = {
		setBadgeText: ({ text }) => {
			texts.push(text);
			return Promise.resolve();
		},
		setBadgeBackgroundColor: () => Promise.resolve(),
	};
	return { action, texts };
};

/**
 * background.ts と同じ順で組み立てる:
 * 保存先 → 通知を挟む LogSink → Logger → 通知処理 → 拡張機能状態の管理
 */
const setup = (
	options: {
		store?: NotificationStore;
		inner?: LogSink;
		session?: Record<string, unknown>;
	} = {},
) => {
	let time = 0;
	let ids = 0;
	const generateId = () => uuid(++ids);
	const persisted = new InMemoryLogSink();
	const inner = options.inner ?? persisted;
	const { storage: sessionStorage, data: session } = createMemoryStorage(options.session);
	const store = options.store ?? createNotificationStore(sessionStorage);
	const events: NotificationEvent[] = [];

	let handle: ((entry: Parameters<LogSink['write']>[0]) => void) | null = null;
	const sink = createNotifyingLogSink(inner, (entry) => handle?.(entry));
	const createModuleLogger = (module: string): Logger =>
		createLogger({ module, sink, extensionVersion: '1.0.0', now: () => time, generateId });

	const service = createNotificationService({
		center: createNotificationCenter({
			now: () => time,
			generateId,
			ignoredIssueSources: ['ERROR_NOTIFICATION'],
		}),
		store,
		logger: createModuleLogger(NOTIFICATIONS_MODULE),
		onNotify: (event) => events.push(event),
	});
	handle = (entry) => service.handleLogEntry(entry);

	const { action, texts } = createFakeAction();
	const { storageLog } = createTestStorageLog();
	const manager = createExtensionStateManager({
		settingsStore: createSettingsStore({ storage: createTestKeyValueStorage(), storageLog }),
		badge: action,
		logger: createModuleLogger('extension-state'),
		onIssuesChanged: (issues) => service.syncIssues(issues),
	});
	service.connectExtensionState(manager);

	const settle = async () => {
		for (let i = 0; i < 5; i++) {
			await service.whenIdle();
			await manager.whenIdle();
		}
	};
	const saved = () => (session[ACTIVE_NOTIFICATIONS_KEY] ?? []) as ActiveNotification[];

	return {
		service,
		manager,
		logger: createModuleLogger('storage'),
		persisted,
		events,
		texts,
		settle,
		saved,
		advance: (ms: number) => {
			time += ms;
		},
	};
};

const logStorageError = (logger: Logger) =>
	logger.log({
		level: 'ERROR',
		category: 'STORAGE',
		event: 'storage.write',
		message: '保存に失敗しました',
		result: 'FAILURE',
		errorCode: 'STORAGE_WRITE_FAILED',
	});

describe('createNotificationService', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, setupStatus: 'COMPLETED' });
	});

	it('ERROR のログで通知イベントを発行し、拡張機能ページ向けに保存してバッジを ERR にする（AC-066）', async () => {
		const ctx = setup();
		await ctx.manager.initialize();
		await ctx.service.start();
		await logStorageError(ctx.logger);
		await ctx.settle();

		expect(ctx.events).toHaveLength(1);
		expect(ctx.events[0]?.notification).toMatchObject({
			level: 'ERROR',
			channels: ['BADGE', 'RELATED_SCREEN'],
			errorCode: 'STORAGE_WRITE_FAILED',
		});
		expect(ctx.saved()).toEqual([expect.objectContaining({ level: 'ERROR', persistent: false })]);
		expect(ctx.manager.getState()).toBe('ERROR');
		expect(ctx.manager.getSnapshot().issues).toEqual([
			expect.objectContaining({ source: 'ERROR_NOTIFICATION', severity: 'ERROR', reason: 'ERROR' }),
		]);
		expect(ctx.texts.at(-1)).toBe('ERR');
	});

	it('WARN のログは管理画面の警告だけで、バッジは変えない', async () => {
		const ctx = setup();
		await ctx.manager.initialize();
		await ctx.logger.log({
			level: 'WARN',
			category: 'SYSTEM',
			event: 'storage.slow',
			message: '保存に時間がかかっています',
			result: 'SUCCESS',
		});
		await ctx.settle();
		expect(ctx.saved()).toEqual([
			expect.objectContaining({ level: 'WARN', channels: ['ADMIN_WARNING'] }),
		]);
		expect(ctx.manager.getState()).toBe('ACTIVE');
	});

	it('FATAL のログは重大警告の通知イベントを発行する', async () => {
		const ctx = setup();
		await ctx.manager.initialize();
		await ctx.logger.log({
			level: 'FATAL',
			category: 'SYSTEM',
			event: 'system.crashed',
			message: '処理を継続できません',
			result: 'FAILURE',
			errorCode: 'UNHANDLED_EXCEPTION',
		});
		await ctx.settle();
		expect(ctx.events[0]?.notification.channels).toEqual(['BADGE', 'CRITICAL_ALERT']);
		expect(ctx.manager.getState()).toBe('ERROR');
	});

	it('同一原因の連続発生は通知を抑制し、ログの記録は継続する（AC-067）', async () => {
		const ctx = setup();
		await ctx.manager.initialize();
		for (let i = 0; i < 5; i++) {
			await logStorageError(ctx.logger);
			ctx.advance(1000);
		}
		await ctx.settle();

		expect(ctx.events).toHaveLength(1);
		expect(ctx.persisted.entries.filter((e) => e.event === 'storage.write')).toHaveLength(5);
		expect(ctx.saved()).toEqual([
			expect.objectContaining({ occurrenceCount: 5, suppressedCount: 4 }),
		]);

		// 抑制期間を過ぎたら再び通知する
		ctx.advance(WINDOW);
		await logStorageError(ctx.logger);
		await ctx.settle();
		expect(ctx.events).toHaveLength(2);
	});

	it('表示期間が過ぎた通知は取り除き、バッジの異常を解消する', async () => {
		const ctx = setup();
		await ctx.manager.initialize();
		await logStorageError(ctx.logger);
		await ctx.settle();
		expect(ctx.manager.getState()).toBe('ERROR');

		ctx.advance(RETENTION);
		// 次の処理（ここでは INFO のログでは処理しないため WARN のログ）で期限切れを反映する
		await ctx.logger.log({
			level: 'WARN',
			category: 'SYSTEM',
			event: 'other.warning',
			message: '別の警告',
			result: 'SUCCESS',
		});
		await ctx.settle();
		expect(ctx.saved().map((n) => n.level)).toEqual(['WARN']);
		expect(ctx.manager.getState()).toBe('ACTIVE');
	});

	it('保護機能に影響する異常は原因が解消するまで表示を維持する', async () => {
		const ctx = setup();
		await ctx.manager.initialize();
		ctx.manager.handleLogPersistenceEvent({
			type: 'LOG_PERSISTENCE_FAILED',
			extensionState: 'DEGRADED',
			errorCode: 'LOG_PERSIST_FAILED',
			reason: 'RETRY_EXHAUSTED',
			status: {
				health: 'DEGRADED',
				bufferedCount: 1,
				bufferedBytes: 10,
				droppedCount: 0,
				lastFailureReason: 'RETRY_EXHAUSTED',
				lastFailureAt: 0,
				rotationFailureCount: 0,
				notificationFailureCount: 0,
			},
		});
		await ctx.settle();
		expect(ctx.saved()).toEqual([
			expect.objectContaining({
				causeKey: 'issue:LOG_PERSISTENCE',
				level: 'WARN',
				persistent: true,
				errorCode: 'LOG_PERSIST_FAILED',
			}),
		]);

		// 時間が経っても、別の通知で期限切れを処理しても取り除かない
		ctx.advance(RETENTION * 3);
		await logStorageError(ctx.logger);
		await ctx.settle();
		expect(ctx.saved().some((n) => n.causeKey === 'issue:LOG_PERSISTENCE')).toBe(true);

		// 原因が解消したら取り除く
		ctx.manager.handleLogPersistenceEvent({
			type: 'LOG_PERSISTENCE_RECOVERED',
			status: {
				health: 'HEALTHY',
				bufferedCount: 0,
				bufferedBytes: 0,
				droppedCount: 0,
				lastFailureReason: null,
				lastFailureAt: null,
				rotationFailureCount: 0,
				notificationFailureCount: 0,
			},
		});
		await ctx.settle();
		expect(ctx.saved().some((n) => n.causeKey === 'issue:LOG_PERSISTENCE')).toBe(false);
	});

	it('起動時に保存済みの通知を引き継ぎ、接続した拡張機能状態のバッジに反映する', async () => {
		const first = setup();
		await first.manager.initialize();
		await logStorageError(first.logger);
		await first.settle();

		// Service Worker の再起動を想定し、同じ session ストレージの内容で組み立て直す
		const restarted = setup({ session: { [ACTIVE_NOTIFICATIONS_KEY]: first.saved() } });
		await restarted.manager.initialize();
		await restarted.service.start();
		await restarted.settle();
		expect(restarted.saved()).toHaveLength(1);
		expect(restarted.manager.getState()).toBe('ERROR');
	});

	it('保存済みの通知を読み込めない場合は記録して空の状態で開始する（通知のログは通知しない）', async () => {
		const ctx = setup({ session: { [ACTIVE_NOTIFICATIONS_KEY]: [{ invalid: true }] } });
		await ctx.manager.initialize();
		await ctx.service.start();
		await ctx.settle();
		expect(ctx.persisted.entries).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					module: NOTIFICATIONS_MODULE,
					event: NOTIFICATION_EVENTS.restoreFailed,
					level: 'WARN',
					errorCode: 'STORAGE_READ_FAILED',
				}),
			]),
		);
		expect(ctx.saved()).toEqual([]);
		expect(ctx.events).toEqual([]);
	});

	it('通知を保存できない場合も失敗を記録し、ログの記録とバッジ表示は続ける', async () => {
		const store: NotificationStore = {
			load: () => Promise.resolve([]),
			save: vi.fn(() => Promise.reject(new Error('session unavailable'))),
		};
		const ctx = setup({ store });
		await ctx.manager.initialize();
		await logStorageError(ctx.logger);
		await ctx.settle();
		expect(ctx.persisted.entries.some((e) => e.event === NOTIFICATION_EVENTS.saveFailed)).toBe(
			true,
		);
		expect(ctx.persisted.entries.some((e) => e.event === 'storage.write')).toBe(true);
		expect(ctx.manager.getState()).toBe('ERROR');
		expect(ctx.service.getLogFailureCount()).toBe(0);
	});

	it('通知処理のログ記録自体が失敗した場合は回数を残し、再帰しない', async () => {
		const failing: LogSink = { write: () => Promise.reject(new Error('log unavailable')) };
		const store: NotificationStore = {
			load: () => Promise.reject(new Error('session unavailable')),
			save: () => Promise.resolve(),
		};
		const ctx = setup({ inner: failing, store });
		await ctx.service.start();
		await ctx.settle();
		expect(ctx.service.getLogFailureCount()).toBe(1);
		expect(ctx.events).toEqual([]);
	});
});

describe('createNotifyingLogSink', () => {
	it('通知処理に渡したうえで、元の保存先にもログを渡す', async () => {
		const inner = new InMemoryLogSink();
		const seen: string[] = [];
		const sink = createNotifyingLogSink(inner, (entry) => seen.push(entry.id));
		await sink.write(logEntry(1));
		expect(seen).toEqual([uuid(1)]);
		expect(inner.entries).toHaveLength(1);
	});

	it('通知処理が例外を投げてもログは保存し、例外は呼び出し元に伝える（握りつぶさない）', async () => {
		const inner = new InMemoryLogSink();
		const sink = createNotifyingLogSink(inner, () => {
			throw new Error('notify failed');
		});
		await expect(sink.write(logEntry(1))).rejects.toThrow('notify failed');
		expect(inner.entries).toHaveLength(1);
	});

	it('保存先の失敗は通知処理の後に呼び出し元へ伝える', async () => {
		const seen: string[] = [];
		const sink = createNotifyingLogSink(
			{ write: () => Promise.reject(new Error('persist failed')) },
			(entry) => seen.push(entry.id),
		);
		await expect(sink.write(logEntry(1))).rejects.toThrow('persist failed');
		expect(seen).toEqual([uuid(1)]);
	});
});
