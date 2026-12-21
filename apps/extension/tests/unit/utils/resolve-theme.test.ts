import { resolveTheme } from '@/src/utils/resolve-theme';
import { describe, expect, it } from 'vitest';

describe('resolveTheme', () => {
	it('system の場合は OS のダークモード設定に従う', () => {
		expect(resolveTheme('system', true)).toBe('dark');
		expect(resolveTheme('system', false)).toBe('light');
	});

	it('ライト・ダークを明示した場合は OS 設定にかかわらずその値を使う', () => {
		expect(resolveTheme('light', true)).toBe('light');
		expect(resolveTheme('dark', false)).toBe('dark');
	});
});
