import { DASHBOARD_MESSAGES, translateDashboard } from '@/src/i18n/dashboard-messages';
import { LOCALES } from '@/src/i18n/locale';
import { EXTENSION_STATES } from '@/src/schemas/local-settings';
import { describe, expect, it } from 'vitest';

describe('ポップアップ・ダッシュボードの表示文言', () => {
	it('日本語と英語が同じキーを持ち、空の文言がない', () => {
		const jaKeys = Object.keys(DASHBOARD_MESSAGES.ja).sort();
		for (const locale of LOCALES) {
			expect(Object.keys(DASHBOARD_MESSAGES[locale]).sort()).toEqual(jaKeys);
			for (const text of Object.values(DASHBOARD_MESSAGES[locale])) {
				expect(text.trim()).not.toBe('');
			}
		}
	});

	it('すべての拡張機能の状態に表示名と説明がある', () => {
		for (const state of EXTENSION_STATES) {
			expect(translateDashboard('ja', `state.${state}`)).not.toBe('');
			expect(translateDashboard('en', `state.description.${state}`)).not.toBe('');
		}
	});

	it('プレースホルダーを置き換える', () => {
		expect(translateDashboard('ja', 'dashboard.count', { count: 5 })).toBe('5 件');
	});
});
