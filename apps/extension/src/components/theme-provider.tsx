import type { ThemePreference } from '@/src/types/general-settings';
import { resolveTheme, type Theme } from '@/src/utils/resolve-theme';
import { type ReactNode, useEffect, useSyncExternalStore } from 'react';

const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

function subscribeSystemTheme(onChange: () => void): () => void {
	const query = window.matchMedia(DARK_SCHEME_QUERY);
	query.addEventListener('change', onChange);
	return () => query.removeEventListener('change', onChange);
}

function getSystemPrefersDark(): boolean {
	return window.matchMedia(DARK_SCHEME_QUERY).matches;
}

/** OS のテーマ設定を購読し、変更があれば再描画する */
function useResolvedTheme(preference: ThemePreference): Theme {
	const systemPrefersDark = useSyncExternalStore(subscribeSystemTheme, getSystemPrefersDark);
	return resolveTheme(preference, systemPrefersDark);
}

type ThemeProviderProps = {
	preference: ThemePreference;
	children: ReactNode;
};

/**
 * テーマを文書のルート要素に反映する。Tailwind の `dark:` は `.dark` クラスで切り替わる
 * （src/assets/tailwind.css の custom-variant）。
 */
export function ThemeProvider({ preference, children }: ThemeProviderProps) {
	const theme = useResolvedTheme(preference);

	useEffect(() => {
		const root = document.documentElement;
		root.classList.toggle('dark', theme === 'dark');
		root.style.colorScheme = theme;
	}, [theme]);

	return children;
}
