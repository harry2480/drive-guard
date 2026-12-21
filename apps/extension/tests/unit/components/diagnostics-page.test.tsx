// @vitest-environment happy-dom
import { DiagnosticsPage } from '@/src/components/diagnostics-page';
import { I18nProvider } from '@/src/components/i18n-provider';
import {
	DIAGNOSTIC_ITEM_IDS,
	type DiagnosticItemResult,
	type DiagnosticReport,
} from '@/src/diagnostics/diagnostic-result';
import type { DiagnosticsRunner } from '@/src/diagnostics/diagnostics-runner';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const item = (
	id: DiagnosticItemResult['id'],
	overrides: Partial<DiagnosticItemResult> = {},
): DiagnosticItemResult => ({
	id,
	status: 'PASS',
	reason: 'OK',
	detail: null,
	errorCode: null,
	durationMs: 3,
	...overrides,
});

const report: DiagnosticReport = {
	startedAt: '2026-01-01T00:00:00.000Z',
	finishedAt: '2026-01-01T00:00:01.000Z',
	durationMs: 1000,
	overall: 'FAIL',
	items: DIAGNOSTIC_ITEM_IDS.map((id) => {
		switch (id) {
			case 'EXTENSION_VERSION':
				return item(id, { detail: '1.0.0' });
			case 'AUTHENTICATOR':
				return item(id, { status: 'WARN', reason: 'NO_CREDENTIAL' });
			case 'STORAGE':
				return item(id, {
					status: 'FAIL',
					reason: 'READ_BACK_MISMATCH',
					errorCode: 'STORAGE_READ_FAILED',
				});
			case 'CONTENT_SCRIPT':
				return item(id, { status: 'UNKNOWN', reason: 'NOT_CONNECTED' });
			default:
				return item(id);
		}
	}),
};

const renderPage = (runner: DiagnosticsRunner, locale: 'ja' | 'en' = 'ja') =>
	render(
		<I18nProvider locale={locale}>
			<DiagnosticsPage runner={runner} timeZone="UTC" />
		</I18nProvider>,
	);

describe('診断画面（UI-013）', () => {
	it('診断を実行し、各項目の結果を PASS・WARN・FAIL・UNKNOWN で表示する（AC-050）', async () => {
		const user = userEvent.setup();
		const run = vi.fn(() => Promise.resolve(report));
		renderPage({ run });

		expect(screen.getByRole('status').textContent).toContain('まだ診断を実行していません。');
		await user.click(screen.getByRole('button', { name: '診断を実行' }));

		expect(run).toHaveBeenCalledOnce();
		expect(await screen.findByRole('table')).toBeTruthy();
		expect(screen.getByRole('status').textContent).toContain('全体の結果: FAIL（異常）');
		expect(screen.getAllByRole('row')).toHaveLength(DIAGNOSTIC_ITEM_IDS.length + 1);

		const rowOf = (name: string) => screen.getByRole('row', { name: new RegExp(name) });
		expect(within(rowOf('拡張機能のバージョン')).getByText('PASS（正常）')).toBeTruthy();
		expect(within(rowOf('拡張機能のバージョン')).getByText('1.0.0')).toBeTruthy();
		expect(within(rowOf('認証器の利用可否')).getByText('WARN（注意）')).toBeTruthy();
		expect(within(rowOf('ストレージの読み書き')).getByText('FAIL（異常）')).toBeTruthy();
		expect(within(rowOf('ストレージの読み書き')).getByText('STORAGE_READ_FAILED')).toBeTruthy();
		const contentScript = rowOf('Content Script の動作状態');
		expect(within(contentScript).getByText('UNKNOWN（判定不能）')).toBeTruthy();
		expect(within(contentScript).getByText(/未接続のため判定できません/)).toBeTruthy();
		expect(screen.getByText(/最終診断日時/)).toBeTruthy();
	});

	it('結果を色だけでなく記号と文言で区別する', async () => {
		const user = userEvent.setup();
		const { container } = renderPage({ run: () => Promise.resolve(report) });
		await user.click(screen.getByRole('button', { name: '診断を実行' }));
		await screen.findByRole('table');

		const tones = [...container.querySelectorAll('[data-tone]')].map((node) =>
			node.getAttribute('data-tone'),
		);
		expect(new Set(tones)).toEqual(new Set(['success', 'warning', 'error', 'info']));
	});

	it('実行中はボタンを無効にする', async () => {
		const user = userEvent.setup();
		let resolve: (value: DiagnosticReport) => void = () => {};
		renderPage({ run: () => new Promise((done) => (resolve = done)) });

		await user.click(screen.getByRole('button', { name: '診断を実行' }));
		expect(screen.getByRole('button', { name: '診断を実行' })).toHaveProperty('disabled', true);
		expect(screen.getByRole('status').textContent).toContain('診断を実行しています…');

		resolve(report);
		expect(await screen.findByRole('table')).toBeTruthy();
		expect(screen.getByRole('button', { name: '診断を実行' })).toHaveProperty('disabled', false);
	});

	it('診断自体を実行できなかった場合はエラーコード付きで表示する', async () => {
		const user = userEvent.setup();
		renderPage({ run: () => Promise.reject(new Error('unexpected')) });

		await user.click(screen.getByRole('button', { name: '診断を実行' }));

		expect(await screen.findByText('UNKNOWN_ERROR')).toBeTruthy();
		expect(screen.getByText(/診断を実行できませんでした/)).toBeTruthy();
	});

	it('英語でも表示できる', async () => {
		const user = userEvent.setup();
		renderPage({ run: () => Promise.resolve(report) }, 'en');
		await user.click(screen.getByRole('button', { name: 'Run diagnostics' }));
		expect(await screen.findByText('Storage read/write')).toBeTruthy();
	});
});
