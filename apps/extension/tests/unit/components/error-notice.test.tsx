// @vitest-environment happy-dom
import { ErrorNotice } from '@/src/components/error-notice';
import { I18nProvider } from '@/src/components/i18n-provider';
import type { Locale } from '@/src/i18n/locale';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);

function renderNotice(locale: Locale, detail?: string) {
	return render(
		<I18nProvider locale={locale}>
			<ErrorNotice code="STORAGE_WRITE_FAILED" detail={detail}>
				<button type="button">再試行</button>
			</ErrorNotice>
		</I18nProvider>,
	);
}

describe('ErrorNotice', () => {
	it('エラーコードと共通の利用者向け説明・画面ごとの補足を併記し、スクリーンリーダーに通知する', () => {
		renderNotice('ja', '変更は反映されていません。');
		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('エラーが発生しました');
		expect(alert.textContent).toContain('保存データの書き込みに失敗しました。');
		expect(alert.textContent).toContain('変更は反映されていません。');
		expect(alert.textContent).toContain('エラーコード: STORAGE_WRITE_FAILED');
		expect(screen.getByRole('button', { name: '再試行' })).toBeTruthy();
	});

	it('見出し・説明・ラベルは表示言語に従い、補足は省略できる', () => {
		renderNotice('en');
		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('An error occurred');
		expect(alert.textContent).toContain('Failed to write saved data.');
		expect(alert.textContent).toContain('Error code: STORAGE_WRITE_FAILED');
		expect(alert.querySelectorAll('p')).toHaveLength(3);
	});
});
