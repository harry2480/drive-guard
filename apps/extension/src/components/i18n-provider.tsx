import type { Locale } from '@/src/i18n/locale';
import { type MessageKey, type MessageParams, translate } from '@/src/i18n/messages';
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';

type I18nContextValue = {
	locale: Locale;
	t: (key: MessageKey, params?: MessageParams) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

type I18nProviderProps = {
	locale: Locale;
	children: ReactNode;
};

/** 表示言語を配下のコンポーネントに提供し、スクリーンリーダー向けに文書の lang 属性を合わせる */
export function I18nProvider({ locale, children }: I18nProviderProps) {
	const value = useMemo<I18nContextValue>(
		() => ({ locale, t: (key, params) => translate(locale, key, params) }),
		[locale],
	);

	useEffect(() => {
		document.documentElement.lang = locale;
	}, [locale]);

	return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18nContextValue {
	const value = useContext(I18nContext);
	if (!value) {
		throw new Error('useI18n は I18nProvider の内側で呼び出してください');
	}
	return value;
}
