// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { downloadLogExportFile, LogExportPanel } from '@/src/components/log-export-panel';
import { AppError } from '@/src/errors/app-error';
import type { LogExporter, LogExportFile, LogExportRequest } from '@/src/logging/log-export';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
	// 失敗時の console.error 出力をテストログに出さない
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const fakeFile = (request: LogExportRequest): LogExportFile => ({
	format: request.format,
	scope: request.filter === undefined ? 'all' : 'filtered',
	exportedCount: 3,
	scannedCount: 5,
	fileName: `drive-guard-logs.${request.format}`,
	blob: new Blob(['[]']),
});

const fakeExporter = (impl?: (request: LogExportRequest) => Promise<LogExportFile>) => {
	const exportToFile = vi.fn(
		impl ?? ((request: LogExportRequest) => Promise.resolve(fakeFile(request))),
	);
	const exporter: LogExporter = { exportTo: vi.fn(), exportToFile };
	return { exporter, exportToFile };
};

describe('ログのエクスポート操作', () => {
	it('選択した形式で全件を出力し、保存処理に渡す', async () => {
		const user = userEvent.setup();
		const { exporter, exportToFile } = fakeExporter();
		const save = vi.fn();
		render(
			<I18nProvider locale="ja">
				<LogExportPanel exporter={exporter} save={save} />
			</I18nProvider>,
		);

		await user.selectOptions(screen.getByRole('combobox', { name: '出力形式' }), 'csv');
		await user.click(screen.getByRole('button', { name: 'すべてのログを出力' }));

		expect(exportToFile).toHaveBeenCalledWith({ format: 'csv', filter: undefined });
		expect(save).toHaveBeenCalledWith(
			expect.objectContaining({ fileName: 'drive-guard-logs.csv' }),
		);
		expect(
			await screen.findByText('3 件のログを drive-guard-logs.csv に出力しました。'),
		).toBeTruthy();
	});

	it('現在の絞り込み条件で出力する', async () => {
		const user = userEvent.setup();
		const { exporter, exportToFile } = fakeExporter();
		const filter = vi.fn(() => true);
		render(
			<I18nProvider locale="en">
				<LogExportPanel exporter={exporter} filter={filter} save={vi.fn()} />
			</I18nProvider>,
		);

		await user.click(screen.getByRole('button', { name: 'Export filtered logs' }));

		expect(exportToFile).toHaveBeenCalledWith({ format: 'json', filter });
	});

	it('絞り込み条件が無い場合は絞り込み出力を無効にする', () => {
		const { exporter } = fakeExporter();
		render(
			<I18nProvider locale="ja">
				<LogExportPanel exporter={exporter} save={vi.fn()} />
			</I18nProvider>,
		);
		const button = screen.getByRole('button', { name: '絞り込み条件で出力' }) as HTMLButtonElement;
		expect(button.disabled).toBe(true);
	});

	it('失敗時は LOG_EXPORT_FAILED をエラーコード付きで表示し、保存しない', async () => {
		const user = userEvent.setup();
		const { exporter } = fakeExporter(() =>
			Promise.reject(new AppError('LOG_EXPORT_FAILED', 'Failed to export logs')),
		);
		const save = vi.fn();
		render(
			<I18nProvider locale="ja">
				<LogExportPanel exporter={exporter} save={save} />
			</I18nProvider>,
		);

		await user.click(screen.getByRole('button', { name: 'すべてのログを出力' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('LOG_EXPORT_FAILED');
		expect(save).not.toHaveBeenCalled();
	});
});

describe('downloadLogExportFile', () => {
	it('Blob URL とファイル名を設定したリンクをクリックし、URL を解放する', async () => {
		vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-url');
		const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		const clicked: HTMLAnchorElement[] = [];
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
			this: HTMLAnchorElement,
		) {
			clicked.push(this);
		});

		downloadLogExportFile(fakeFile({ format: 'jsonl' }));

		expect(clicked).toHaveLength(1);
		expect(clicked[0]?.download).toBe('drive-guard-logs.jsonl');
		expect(clicked[0]?.getAttribute('href')).toBe('blob:test-url');
		expect(clicked[0]?.isConnected).toBe(false);
		await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-url'));
	});
});
