import {
	deriveLogStorageStatus,
	deriveUnresolvedIssues,
	recentPeriodStart,
	toCappedCount,
} from '@/src/dashboard/dashboard-summary';
import type {
	DashboardIssue,
	DashboardSection,
	LogStorageUsage,
} from '@/src/dashboard/dashboard-snapshot';
import { describe, expect, it } from 'vitest';
import { logEntry } from '../helpers/log-entry-fixture';

const stateChange = (context: Record<string, unknown>) =>
	logEntry(1, {
		category: 'SYSTEM',
		module: 'extension-state',
		event: 'extension_state.changed',
		operation: null,
		result: 'SUCCESS',
		context,
	});

const usage = (entryCount: number, bytes: number): DashboardSection<LogStorageUsage> => ({
	status: 'ready',
	value: { entryCount, bytes, maxCount: 100, maxBytes: 1000 },
});
const issues = (value: DashboardIssue[]): DashboardSection<readonly DashboardIssue[]> => ({
	status: 'ready',
	value,
});

describe('recentPeriodStart', () => {
	it('現在時刻から指定日数前の UTC 日時を返す', () => {
		expect(recentPeriodStart(Date.parse('2026-01-08T00:00:00.000Z'), 7)).toBe(
			'2026-01-01T00:00:00.000Z',
		);
	});
});

describe('toCappedCount', () => {
	it('上限未満なら件数をそのまま返す', () => {
		expect(toCappedCount(3, false, 1000)).toEqual({ count: 3, capped: false });
	});

	it('続きがある場合は上限到達として扱う', () => {
		expect(toCappedCount(1000, true, 1000)).toEqual({ count: 1000, capped: true });
	});
});

describe('deriveUnresolvedIssues', () => {
	it('ACTIVE などの正常状態では未解消の異常はない', () => {
		expect(
			deriveUnresolvedIssues('ACTIVE', stateChange({ state: 'ACTIVE', issueSources: [] })),
		).toEqual([]);
	});

	it('最新の状態変更ログから発生元の一覧と、きっかけの異常のエラーコードを復元する', () => {
		const latest = stateChange({
			state: 'ERROR',
			issueSources: ['LOG_PERSISTENCE', 'SETTINGS_STORAGE'],
			issueSource: 'SETTINGS_STORAGE',
			issueErrorCode: 'MIGRATION_FAILED',
		});
		expect(deriveUnresolvedIssues('ERROR', latest)).toEqual([
			{ source: 'LOG_PERSISTENCE', errorCode: null },
			{ source: 'SETTINGS_STORAGE', errorCode: 'MIGRATION_FAILED' },
		]);
	});

	it('異常状態なのに発生元を特定できない場合は、発生元不明の異常を返す', () => {
		expect(deriveUnresolvedIssues('DEGRADED', undefined)).toEqual([
			{ source: 'UNKNOWN', errorCode: null },
		]);
		expect(deriveUnresolvedIssues('DEGRADED', stateChange({ unexpected: true }))).toEqual([
			{ source: 'UNKNOWN', errorCode: null },
		]);
	});
});

describe('deriveLogStorageStatus', () => {
	it('使用量に余裕があり異常がなければ OK', () => {
		expect(deriveLogStorageStatus(usage(10, 100), issues([]))).toBe('OK');
	});

	it('件数または容量が上限の 90% 以上なら NEAR_CAPACITY', () => {
		expect(deriveLogStorageStatus(usage(90, 100), issues([]))).toBe('NEAR_CAPACITY');
		expect(deriveLogStorageStatus(usage(10, 900), issues([]))).toBe('NEAR_CAPACITY');
	});

	it('ログ保存の異常が未解消なら FAILING', () => {
		expect(
			deriveLogStorageStatus(
				usage(10, 100),
				issues([{ source: 'LOG_PERSISTENCE', errorCode: null }]),
			),
		).toBe('FAILING');
	});

	it('使用量か異常の一覧を取得できなければ OK とせず UNKNOWN', () => {
		const unavailable = { status: 'unavailable', errorCode: 'STORAGE_READ_FAILED' } as const;
		expect(deriveLogStorageStatus(unavailable, issues([]))).toBe('UNKNOWN');
		expect(deriveLogStorageStatus(usage(10, 100), unavailable)).toBe('UNKNOWN');
	});
});
