import { resolveLocale } from '@/src/i18n/locale';
import { describe, expect, it } from 'vitest';

describe('resolveLocale', () => {
	it('言語を明示した場合はブラウザの表示言語にかかわらずその言語を使う', () => {
		expect(resolveLocale('ja', 'en-US')).toBe('ja');
		expect(resolveLocale('en', 'ja')).toBe('en');
	});

	it('system の場合はブラウザの表示言語に従う', () => {
		expect(resolveLocale('system', 'ja')).toBe('ja');
		expect(resolveLocale('system', 'ja-JP')).toBe('ja');
		expect(resolveLocale('system', 'en-GB')).toBe('en');
		expect(resolveLocale('system', 'EN_us')).toBe('en');
	});

	it('system で対応していない言語・空文字の場合は英語にする', () => {
		expect(resolveLocale('system', 'fr-FR')).toBe('en');
		expect(resolveLocale('system', '')).toBe('en');
	});
});
