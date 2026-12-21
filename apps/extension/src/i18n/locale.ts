/** 拡張機能が対応する表示言語 */
export const LOCALES = ['ja', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** 一般設定で選べる言語。`system` はブラウザの表示言語に従う */
export const LANGUAGE_PREFERENCES = ['system', ...LOCALES] as const;
export type LanguagePreference = (typeof LANGUAGE_PREFERENCES)[number];

/** 対応していない言語のときに使う言語 */
const FALLBACK_LOCALE: Locale = 'en';

/**
 * 言語設定とブラウザの表示言語から、実際に使う表示言語を決める。
 * Google Drive の表示言語とは独立して決める（NFR-007）。
 */
export function resolveLocale(preference: LanguagePreference, uiLanguage: string): Locale {
	if (preference !== 'system') {
		return preference;
	}
	const primary = uiLanguage.trim().toLowerCase().split(/[-_]/)[0];
	return LOCALES.find((locale) => locale === primary) ?? FALLBACK_LOCALE;
}
