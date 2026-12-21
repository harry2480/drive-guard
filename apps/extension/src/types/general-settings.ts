import type { LanguagePreference } from '@/src/i18n/locale';

/** 一般設定で選べるテーマ。`system` は OS のテーマ設定に従う */
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** 一般設定（UI-015） */
export type GeneralSettings = {
	language: LanguagePreference;
	theme: ThemePreference;
};

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
	language: 'system',
	theme: 'system',
};

/**
 * 一般設定の保存先。永続化の実装（chrome.storage.local と Zod 検証）は設定ストア（#29）で提供し、
 * 画面はこのインターフェースだけに依存する。読み書きに失敗した場合は reject する。
 */
export type GeneralSettingsStore = {
	load(): Promise<GeneralSettings>;
	save(settings: GeneralSettings): Promise<void>;
};
