import { formatTimestamp, getLocalTimeZone } from '@/src/utils/format-timestamp';
import { describe, expect, it } from 'vitest';

describe('formatTimestamp', () => {
	const utc = '2026-01-01T00:30:15.000Z';

	it('指定したタイムゾーンの時刻で表示する', () => {
		expect(formatTimestamp(utc, 'ja', 'Asia/Tokyo')).toContain('2026/01/01 09:30:15');
		expect(formatTimestamp(utc, 'en', 'America/New_York')).toContain('12/31/2025');
		expect(formatTimestamp(utc, 'en', 'America/New_York')).toContain('19:30:15');
	});

	it('タイムゾーンを省略するとローカルタイムゾーンで表示する', () => {
		expect(formatTimestamp(utc, 'ja')).toBe(formatTimestamp(utc, 'ja', getLocalTimeZone()));
	});

	it('どのタイムゾーンの時刻か分かるようタイムゾーン名を含める', () => {
		expect(formatTimestamp(utc, 'en', 'UTC')).toContain('UTC');
	});
});
