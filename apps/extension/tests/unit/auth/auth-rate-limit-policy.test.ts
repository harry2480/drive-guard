import { describe, expect, it } from 'vitest';
import { getWaitDurationMs, MAX_WAIT_MS } from '@/src/auth/auth-rate-limit-policy';

describe('getWaitDurationMs', () => {
	it.each([
		[0, 0],
		[1, 0],
		[4, 0],
		[5, 30_000],
		[6, 60_000],
		[7, 120_000],
		[8, 240_000],
		[9, 300_000],
		[10, 300_000],
		[1000, 300_000],
	])('連続失敗 %i 回の待機時間は %i ミリ秒（FR-016、AC-031）', (failures, expected) => {
		expect(getWaitDurationMs(failures)).toBe(expected);
	});

	it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
		'不正な回数 %s には最も長い待機時間を返す（Fail Closed）',
		(failures) => {
			expect(getWaitDurationMs(failures)).toBe(MAX_WAIT_MS);
		},
	);
});
