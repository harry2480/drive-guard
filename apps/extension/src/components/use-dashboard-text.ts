import { useI18n } from '@/src/components/i18n-provider';
import { type DashboardMessageKey, translateDashboard } from '@/src/i18n/dashboard-messages';
import type { MessageParams } from '@/src/i18n/messages';
import { useCallback } from 'react';

/** ポップアップ・ダッシュボードの文言を、現在の表示言語で引く */
export function useDashboardText() {
	const { locale } = useI18n();
	const text = useCallback(
		(key: DashboardMessageKey, params?: MessageParams) => translateDashboard(locale, key, params),
		[locale],
	);
	return { locale, text };
}
