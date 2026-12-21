import { describe, expect, it } from 'vitest';
import { EXTENSION_STATE_EVENTS } from '@/src/extension-state/extension-state-manager';
import {
	channelsForLevel,
	isExpired,
	isWithinSuppressionWindow,
	issueCauseKey,
	logCauseKey,
	NOTIFICATION_RETENTION_MS,
	NOTIFICATION_SUPPRESSION_WINDOW_MS,
	NOTIFICATIONS_MODULE,
	shouldNotify,
} from '@/src/notifications/notification-policy';
import { logEntry } from '../helpers/log-entry-fixture';

describe('channelsForLevel（要件 FR-043）', () => {
	it.each([
		['DEBUG', []],
		['INFO', []],
		['WARN', ['ADMIN_WARNING']],
		['ERROR', ['BADGE', 'RELATED_SCREEN']],
		['FATAL', ['BADGE', 'CRITICAL_ALERT']],
	] as const)('%s は %j で通知する', (level, channels) => {
		expect(channelsForLevel(level)).toEqual(channels);
	});
});

describe('shouldNotify', () => {
	it('DEBUG・INFO はログのみで通知しない', () => {
		expect(shouldNotify(logEntry(1, { level: 'DEBUG' }))).toBe(false);
		expect(shouldNotify(logEntry(1, { level: 'INFO' }))).toBe(false);
	});

	it('WARN・ERROR・FATAL は通知する', () => {
		for (const level of ['WARN', 'ERROR', 'FATAL'] as const) {
			expect(shouldNotify(logEntry(1, { level }))).toBe(true);
		}
	});

	it('通知管理自身のログは通知しない（再帰防止）', () => {
		expect(shouldNotify(logEntry(1, { level: 'ERROR', module: NOTIFICATIONS_MODULE }))).toBe(false);
	});

	it('拡張機能の状態変更ログは通知しない（異常は別途通知する）', () => {
		expect(
			shouldNotify(
				logEntry(1, {
					level: 'ERROR',
					module: 'extension-state',
					event: EXTENSION_STATE_EVENTS.changed,
				}),
			),
		).toBe(false);
	});
});

describe('logCauseKey', () => {
	it('モジュール・イベント・エラーコード・レベルが同じログは同じキーになる（メッセージや ID は含めない）', () => {
		const a = logEntry(1, { level: 'ERROR', errorCode: 'STORAGE_WRITE_FAILED', message: 'a' });
		const b = logEntry(2, { level: 'ERROR', errorCode: 'STORAGE_WRITE_FAILED', message: 'b' });
		expect(logCauseKey(a)).toBe(logCauseKey(b));
	});

	it('エラーコード・イベント・レベルが異なれば別の原因とみなす', () => {
		const base = logEntry(1, { level: 'ERROR', errorCode: 'STORAGE_WRITE_FAILED' });
		expect(logCauseKey(base)).not.toBe(logCauseKey({ ...base, errorCode: 'STORAGE_READ_FAILED' }));
		expect(logCauseKey(base)).not.toBe(logCauseKey({ ...base, event: 'other.event' }));
		expect(logCauseKey(base)).not.toBe(logCauseKey({ ...base, level: 'FATAL' }));
		expect(logCauseKey(base)).not.toBe(logCauseKey({ ...base, errorCode: null }));
	});

	it('異常のキーとは重ならない', () => {
		expect(issueCauseKey('LOG_PERSISTENCE')).toBe('issue:LOG_PERSISTENCE');
		expect(logCauseKey(logEntry(1)).startsWith('log:')).toBe(true);
	});
});

describe('isWithinSuppressionWindow', () => {
	it('最後の通知から抑制期間内なら true、期間を過ぎたら false', () => {
		expect(isWithinSuppressionWindow(1000, 1000)).toBe(true);
		expect(isWithinSuppressionWindow(1000, 1000 + NOTIFICATION_SUPPRESSION_WINDOW_MS - 1)).toBe(
			true,
		);
		expect(isWithinSuppressionWindow(1000, 1000 + NOTIFICATION_SUPPRESSION_WINDOW_MS)).toBe(false);
	});

	it('時刻が巻き戻った場合は抑制しない（通知を取りこぼさない）', () => {
		expect(isWithinSuppressionWindow(1000, 999)).toBe(false);
	});
});

describe('isExpired', () => {
	it('保護機能に影響しない通知は最後の発生から表示期間が過ぎたら期限切れ', () => {
		expect(isExpired({ persistent: false, lastOccurredAt: 0 }, NOTIFICATION_RETENTION_MS - 1)).toBe(
			false,
		);
		expect(isExpired({ persistent: false, lastOccurredAt: 0 }, NOTIFICATION_RETENTION_MS)).toBe(
			true,
		);
	});

	it('保護機能に影響する異常は時間が経っても期限切れにしない', () => {
		expect(
			isExpired({ persistent: true, lastOccurredAt: 0 }, NOTIFICATION_RETENTION_MS * 100),
		).toBe(false);
	});
});
