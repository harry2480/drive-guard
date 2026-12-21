// @vitest-environment happy-dom
import { I18nProvider, useI18n } from '@/src/components/i18n-provider';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);

function Title() {
	const { t } = useI18n();
	return <p>{t('settings.general.title')}</p>;
}

describe('I18nProvider', () => {
	it('指定した言語の文言を表示し、文書の lang 属性を合わせる', () => {
		const { rerender } = render(
			<I18nProvider locale="ja">
				<Title />
			</I18nProvider>,
		);
		expect(screen.getByText('一般設定')).toBeTruthy();
		expect(document.documentElement.lang).toBe('ja');

		rerender(
			<I18nProvider locale="en">
				<Title />
			</I18nProvider>,
		);
		expect(screen.getByText('General settings')).toBeTruthy();
		expect(document.documentElement.lang).toBe('en');
	});

	it('Provider の外で useI18n を使うとエラーにする', () => {
		expect(() => render(<Title />)).toThrow('I18nProvider');
	});
});
