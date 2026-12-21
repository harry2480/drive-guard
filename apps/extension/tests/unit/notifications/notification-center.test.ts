import { describe, expect, it } from 'vitest';
import type { ExtensionIssue } from '@/src/extension-state/derive-extension-state';
import {
	createNotificationCenter,
	type NotificationCenterDependencies,
} from '@/src/notifications/notification-center';
import type { ActiveNotification } from '@/src/schemas/active-notification';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

const WINDOW = 1000;
const RETENTION = 10_000;

const setup = (overrides: Partial<NotificationCenterDependencies> = {}) => {
	let time = 0;
	let ids = 0;
	const center = createNotificationCenter({
		now: () => time,
		generateId: () => uuid(++ids),
		suppressionWindowMs: WINDOW,
		retentionMs: RETENTION,
		...overrides,
	});
	return {
		center,
		advance: (ms: number) => {
			time += ms;
		},
	};
};

const errorEntry = (n: number) =>
	logEntry(n, {
		level: 'ERROR',
		module: 'storage',
		event: 'storage.write',
		errorCode: 'STORAGE_WRITE_FAILED',
		message: `保存に失敗しました${n}`,
	});

const issue = (overrides: Partial<ExtensionIssue> = {}): ExtensionIssue => ({
	source: 'LOG_PERSISTENCE',
	severity: 'ERROR',
	errorCode: 'LOG_PERSIST_FAILED',
	reason: 'STORAGE_UNAVAILABLE',
	...overrides,
});

describe('createNotificationCenter', () => {
	describe('ログレベルごとの通知（AC-066）', () => {
		it('DEBUG・INFO は通知しない', () => {
			const { center } = setup();
			expect(center.handleLogEntry(logEntry(1, { level: 'INFO' }))).toEqual({ type: 'IGNORED' });
			expect(center.handleLogEntry(logEntry(2, { level: 'DEBUG' }))).toEqual({ type: 'IGNORED' });
			expect(center.list()).toEqual([]);
		});

		it('WARN は管理画面の警告として通知イベントを発行する', () => {
			const { center } = setup();
			const decision = center.handleLogEntry(logEntry(1, { level: 'WARN' }));
			expect(decision).toMatchObject({
				type: 'NOTIFIED',
				notification: { level: 'WARN', channels: ['ADMIN_WARNING'], persistent: false },
			});
			expect(center.badgeNotifications()).toEqual([]);
		});

		it('ERROR はバッジと関連画面で通知する', () => {
			const { center } = setup();
			const decision = center.handleLogEntry(errorEntry(1));
			expect(decision).toMatchObject({
				type: 'NOTIFIED',
				notification: {
					id: uuid(1),
					level: 'ERROR',
					channels: ['BADGE', 'RELATED_SCREEN'],
					module: 'storage',
					event: 'storage.write',
					errorCode: 'STORAGE_WRITE_FAILED',
					message: '保存に失敗しました1',
					occurrenceCount: 1,
					suppressedCount: 0,
				},
			});
			expect(center.badgeNotifications()).toHaveLength(1);
		});

		it('FATAL はバッジと重大警告で通知する', () => {
			const { center } = setup();
			const decision = center.handleLogEntry(
				logEntry(1, { level: 'FATAL', errorCode: 'UNHANDLED_EXCEPTION' }),
			);
			expect(decision).toMatchObject({
				type: 'NOTIFIED',
				notification: { level: 'FATAL', channels: ['BADGE', 'CRITICAL_ALERT'] },
			});
			expect(center.badgeNotifications()).toHaveLength(1);
		});

		it('標準エラーコードでない値は errorCode を null にする', () => {
			const { center } = setup();
			const decision = center.handleLogEntry(
				logEntry(1, { level: 'WARN', errorCode: 'NOT_A_CODE' }),
			);
			expect(decision).toMatchObject({ notification: { errorCode: null } });
		});
	});

	describe('同一原因の連続通知の抑制（AC-067）', () => {
		it('抑制期間内の同一原因は通知イベントを発行せず、発生回数と抑制回数を数える', () => {
			const { center, advance } = setup();
			expect(center.handleLogEntry(errorEntry(1)).type).toBe('NOTIFIED');
			advance(WINDOW - 1);
			const second = center.handleLogEntry(errorEntry(2));
			expect(second).toMatchObject({
				type: 'SUPPRESSED',
				notification: {
					id: uuid(1),
					occurrenceCount: 2,
					suppressedCount: 1,
					message: '保存に失敗しました2',
					lastOccurredAt: WINDOW - 1,
					lastNotifiedAt: 0,
				},
			});
			expect(center.list()).toHaveLength(1);
		});

		it('抑制期間を過ぎた同一原因は再び通知する', () => {
			const { center, advance } = setup();
			center.handleLogEntry(errorEntry(1));
			advance(WINDOW);
			expect(center.handleLogEntry(errorEntry(2))).toMatchObject({
				type: 'NOTIFIED',
				notification: { id: uuid(1), occurrenceCount: 2, lastNotifiedAt: WINDOW },
			});
		});

		it('原因が異なる通知は抑制しない', () => {
			const { center } = setup();
			center.handleLogEntry(errorEntry(1));
			const other = center.handleLogEntry(
				logEntry(2, { level: 'ERROR', errorCode: 'STORAGE_READ_FAILED' }),
			);
			expect(other.type).toBe('NOTIFIED');
			expect(center.list()).toHaveLength(2);
		});
	});

	describe('表示期間', () => {
		it('保護機能に影響しない通知は最後の発生から表示期間が過ぎたら取り除く', () => {
			const { center, advance } = setup();
			center.handleLogEntry(errorEntry(1));
			advance(RETENTION - 1);
			expect(center.expire()).toBe(0);
			advance(1);
			expect(center.expire()).toBe(1);
			expect(center.list()).toEqual([]);
			expect(center.badgeNotifications()).toEqual([]);
		});

		it('期限切れの同一原因が再発した場合は新しい通知として扱う', () => {
			const { center, advance } = setup();
			center.handleLogEntry(errorEntry(1));
			advance(RETENTION);
			expect(center.handleLogEntry(errorEntry(2))).toMatchObject({
				type: 'NOTIFIED',
				notification: { id: uuid(2), occurrenceCount: 1 },
			});
		});

		it('上限を超えた場合は保護機能に影響しない古い通知から取り除く', () => {
			const { center, advance } = setup({ maxNotifications: 2 });
			center.syncIssues([issue()]);
			advance(1);
			center.handleLogEntry(logEntry(1, { level: 'WARN', event: 'a.event' }));
			advance(1);
			center.handleLogEntry(logEntry(2, { level: 'WARN', event: 'b.event' }));
			expect(center.list().map((n) => n.event)).toEqual([
				'b.event',
				'extension_state.issue.log_persistence',
			]);
		});
	});

	describe('保護機能に影響する異常（原因解消まで表示を維持）', () => {
		it('異常を通知し、時間が経っても原因が解消するまで表示する', () => {
			const { center, advance } = setup();
			const events = center.syncIssues([issue()]);
			expect(events).toEqual([
				{
					type: 'NOTIFIED',
					notification: expect.objectContaining({
						causeKey: 'issue:LOG_PERSISTENCE',
						level: 'ERROR',
						channels: ['BADGE', 'RELATED_SCREEN'],
						persistent: true,
						errorCode: 'LOG_PERSIST_FAILED',
						message: null,
					}),
				},
			]);
			advance(RETENTION * 10);
			expect(center.expire()).toBe(0);
			expect(center.list()).toHaveLength(1);
			// バッジは拡張機能状態の異常として表示されるため、通知由来のバッジには含めない
			expect(center.badgeNotifications()).toEqual([]);

			expect(center.syncIssues([])).toEqual([]);
			expect(center.list()).toEqual([]);
		});

		it('同じ異常が続いている間は再通知しない', () => {
			const { center } = setup();
			center.syncIssues([issue()]);
			expect(center.syncIssues([issue(), issue({ source: 'SETTINGS_STORAGE' })])).toHaveLength(1);
			expect(center.syncIssues([issue(), issue({ source: 'SETTINGS_STORAGE' })])).toEqual([]);
		});

		it('重大度が変わった場合は通知し直す。DEGRADED は警告として扱う', () => {
			const { center } = setup();
			center.syncIssues([issue({ severity: 'DEGRADED' })]);
			expect(center.list()[0]).toMatchObject({ level: 'WARN', channels: ['ADMIN_WARNING'] });
			const events = center.syncIssues([issue({ severity: 'ERROR' })]);
			expect(events).toHaveLength(1);
			expect(events[0]?.notification).toMatchObject({ level: 'ERROR', occurrenceCount: 2 });
		});

		it('除外した発生元の異常は表示しない', () => {
			const { center } = setup({ ignoredIssueSources: ['ERROR_NOTIFICATION'] });
			expect(
				center.syncIssues([issue({ source: 'ERROR_NOTIFICATION', errorCode: 'UNKNOWN_ERROR' })]),
			).toEqual([]);
			expect(center.list()).toEqual([]);
		});
	});

	describe('restore', () => {
		const saved = (overrides: Partial<ActiveNotification>): ActiveNotification => ({
			id: uuid(100),
			causeKey: 'log:storage:storage.write:STORAGE_WRITE_FAILED:ERROR',
			level: 'ERROR',
			channels: ['BADGE', 'RELATED_SCREEN'],
			persistent: false,
			module: 'storage',
			event: 'storage.write',
			errorCode: 'STORAGE_WRITE_FAILED',
			message: '保存に失敗しました',
			firstOccurredAt: 0,
			lastOccurredAt: 0,
			lastNotifiedAt: 0,
			occurrenceCount: 3,
			suppressedCount: 2,
			...overrides,
		});

		it('保護機能に影響しない通知を引き継ぎ、抑制状態も維持する', () => {
			const { center } = setup();
			center.restore([saved({})]);
			expect(center.badgeNotifications()).toHaveLength(1);
			expect(center.handleLogEntry(errorEntry(1))).toMatchObject({
				type: 'SUPPRESSED',
				notification: { occurrenceCount: 4, suppressedCount: 3 },
			});
		});

		it('保護機能に影響する異常は引き継がない（発生元が再び検知した時点で表示する）', () => {
			const { center } = setup();
			center.restore([saved({ persistent: true, causeKey: 'issue:LOG_PERSISTENCE' })]);
			expect(center.list()).toEqual([]);
		});
	});
});
