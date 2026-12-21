import type { ThemePreference } from '@/src/types/general-settings';

export type Theme = 'light' | 'dark';

/** テーマ設定と OS のダークモード設定から、実際に使うテーマを決める */
export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): Theme {
	if (preference !== 'system') {
		return preference;
	}
	return systemPrefersDark ? 'dark' : 'light';
}
