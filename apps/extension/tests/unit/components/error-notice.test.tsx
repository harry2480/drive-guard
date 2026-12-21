// @vitest-environment happy-dom
import { ErrorNotice } from '@/src/components/error-notice';
import { I18nProvider } from '@/src/components/i18n-provider';
import type { Locale } from '@/src/i18n/locale';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);

function renderNotice(locale: Locale) {
	return render(
		<I18nProvider locale={locale}>
			<ErrorNotice code="STORAGE_WRITE_FAILED" description="設定を保存できませんでした。">
				<button type="button">再試行</button>
			</ErrorNotice>
		</I18nProvider>,
	);
}

describe('ErrorNotice', () => {
	it('エラーコードと利用者向け説明を併記し、スクリーンリーダーに通知する', () => {
		renderNotice('ja');
		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('エラーが発生しました');
		expect(alert.textContent).toContain('設定を保存できませんでした。');
		expect(alert.textContent).toContain('エラーコード: STORAGE_WRITE_FAILED');
		expect(screen.getByRole('button', { name: '再試行' })).toBeTruthy();
	});

	it('見出しとラベルは表示言語に従う', () => {
		renderNotice('en');
		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('An error occurred');
		expect(alert.textContent).toContain('Error code: STORAGE_WRITE_FAILED');
	});
});
