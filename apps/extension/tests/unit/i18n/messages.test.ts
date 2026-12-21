import { LOCALES } from '@/src/i18n/locale';
import { interpolate, MESSAGES, translate } from '@/src/i18n/messages';
import { describe, expect, it } from 'vitest';

describe('表示文言', () => {
	it('日本語と英語が同じキーを持ち、空の文言がない', () => {
		const jaKeys = Object.keys(MESSAGES.ja).sort();
		for (const locale of LOCALES) {
			expect(Object.keys(MESSAGES[locale]).sort()).toEqual(jaKeys);
			for (const text of Object.values(MESSAGES[locale])) {
				expect(text.trim()).not.toBe('');
			}
		}
	});

	it('言語を切り替えると同じキーで別の文言を返す', () => {
		expect(translate('ja', 'settings.general.title')).toBe('一般設定');
		expect(translate('en', 'settings.general.title')).toBe('General settings');
	});
});

describe('interpolate', () => {
	it('params の値で置き換え、params に無いプレースホルダーは残す', () => {
		expect(interpolate('{count} 件・{missing}', { count: 3 })).toBe('3 件・{missing}');
	});

	it('プレースホルダーがなければ文言をそのまま返す', () => {
		expect(interpolate('Error code', { count: 1 })).toBe('Error code');
	});
});
