import { I18nProvider } from '@/src/components/i18n-provider';
import { ThemeProvider } from '@/src/components/theme-provider';
import { resolveLocale } from '@/src/i18n/locale';
import {
	DEFAULT_GENERAL_SETTINGS,
	type GeneralSettings,
	type GeneralSettingsStore,
} from '@/src/types/general-settings';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

export type GeneralSettingsLoadStatus = 'loading' | 'ready' | 'load-failed';

type GeneralSettingsContextValue = {
	settings: GeneralSettings;
	loadStatus: GeneralSettingsLoadStatus;
	/** 保存に成功した場合だけ画面に反映する。失敗した場合は reject する */
	saveSettings: (next: GeneralSettings) => Promise<void>;
};

const GeneralSettingsContext = createContext<GeneralSettingsContextValue | null>(null);

type GeneralSettingsProviderProps = {
	store: GeneralSettingsStore;
	/** ブラウザの表示言語。テストでは固定値を渡す */
	uiLanguage?: string;
	children: ReactNode;
};

/**
 * 一般設定を読み込み、表示言語とテーマを拡張機能ページ全体に適用する。
 * 読み込みに失敗した場合は既定の設定で表示し、loadStatus で失敗を知らせる。
 */
export function GeneralSettingsProvider({
	store,
	uiLanguage = navigator.language,
	children,
}: GeneralSettingsProviderProps) {
	const [settings, setSettings] = useState<GeneralSettings>(DEFAULT_GENERAL_SETTINGS);
	const [loadStatus, setLoadStatus] = useState<GeneralSettingsLoadStatus>('loading');

	useEffect(() => {
		let active = true;
		store.load().then(
			(loaded) => {
				if (!active) return;
				setSettings(loaded);
				setLoadStatus('ready');
			},
			(error: unknown) => {
				// 共通 Logger（#24・#25）の導入後はそちらで記録する
				console.error('[STORAGE_READ_FAILED] 一般設定を読み込めませんでした', error);
				if (!active) return;
				setLoadStatus('load-failed');
			},
		);
		return () => {
			active = false;
		};
	}, [store]);

	const saveSettings = useCallback(
		async (next: GeneralSettings) => {
			await store.save(next);
			setSettings(next);
		},
		[store],
	);

	return (
		<GeneralSettingsContext value={{ settings, loadStatus, saveSettings }}>
			<I18nProvider locale={resolveLocale(settings.language, uiLanguage)}>
				<ThemeProvider preference={settings.theme}>{children}</ThemeProvider>
			</I18nProvider>
		</GeneralSettingsContext>
	);
}

export function useGeneralSettings(): GeneralSettingsContextValue {
	const value = useContext(GeneralSettingsContext);
	if (!value) {
		throw new Error('useGeneralSettings は GeneralSettingsProvider の内側で呼び出してください');
	}
	return value;
}
