import { localDateTimeToUtc } from '@/src/utils/local-datetime';
import { describe, expect, it } from 'vitest';

describe('localDateTimeToUtc', () => {
	it('ローカル時刻として解釈し、UTC の ISO 8601 文字列に変換する', () => {
		expect(localDateTimeToUtc('2026-03-04T09:10', 'start')).toBe(
			new Date(2026, 2, 4, 9, 10, 0, 0).toISOString(),
		);
		expect(localDateTimeToUtc('2026-03-04T09:10:30', 'start')).toBe(
			new Date(2026, 2, 4, 9, 10, 30, 0).toISOString(),
		);
	});

	it('終端では入力の精度に含まれる時刻をすべて含める', () => {
		expect(localDateTimeToUtc('2026-03-04T09:10', 'end')).toBe(
			new Date(2026, 2, 4, 9, 10, 59, 999).toISOString(),
		);
		expect(localDateTimeToUtc('2026-03-04T09:10:30', 'end')).toBe(
			new Date(2026, 2, 4, 9, 10, 30, 999).toISOString(),
		);
		expect(localDateTimeToUtc('2026-03-04T09:10:30.5', 'end')).toBe(
			new Date(2026, 2, 4, 9, 10, 30, 500).toISOString(),
		);
	});

	it.each(['', '2026-03-04', '2026-02-30T00:00', 'not-a-date', '2026-03-04T09:10Z'])(
		'不正または存在しない日時 %s は undefined を返す',
		(value) => {
			expect(localDateTimeToUtc(value, 'start')).toBeUndefined();
		},
	);
});
