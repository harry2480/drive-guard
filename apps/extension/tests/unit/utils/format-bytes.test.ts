import { formatBytes } from '@/src/utils/format-bytes';
import { describe, expect, it } from 'vitest';

describe('formatBytes', () => {
	it('1024 単位で換算して単位を付ける', () => {
		expect(formatBytes(512, 'en')).toBe('512 byte');
		expect(formatBytes(1536, 'en')).toBe('1.5 kB');
		expect(formatBytes(100 * 1024 * 1024, 'en')).toBe('100 MB');
	});

	it('負の値は 0 として扱う', () => {
		expect(formatBytes(-1, 'ja')).toBe(formatBytes(0, 'ja'));
	});
});
