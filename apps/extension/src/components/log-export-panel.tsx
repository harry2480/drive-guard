import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { SelectField } from '@/src/components/select-field';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { LogEntryPredicate, LogExporter, LogExportFile } from '@/src/logging/log-export';
import { LOG_EXPORT_FORMATS, type LogExportFormat } from '@/src/logging/log-export-format';
import { useState } from 'react';

const LOG_EXPORT_FAILED: ErrorCode = 'LOG_EXPORT_FAILED';

/**
 * 生成したファイルを保存させる。既定はアンカー要素の download 属性によるダウンロード。
 * 保護設定のエクスポート（UI-014）でも使うため、ファイル名と内容だけを受け取る
 */
export type SaveLogExportFile = (file: Pick<LogExportFile, 'blob' | 'fileName'>) => void;

/** Blob URL を使ってブラウザのダウンロードを開始する。downloads 権限は使わない */
export const downloadLogExportFile: SaveLogExportFile = (file) => {
	const url = URL.createObjectURL(file.blob);
	try {
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = file.fileName;
		anchor.rel = 'noopener';
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
	} finally {
		// ダウンロード開始後に解放する。同期的に解放すると開始前に URL が無効になるブラウザがある
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}
};

type ExportState =
	| { readonly status: 'idle' }
	| { readonly status: 'running' }
	| { readonly status: 'done'; readonly count: number; readonly fileName: string }
	| { readonly status: 'failed' };

type LogExportPanelProps = {
	exporter: LogExporter;
	/** ログ一覧画面の現在の絞り込み条件。未指定の場合は絞り込み出力を無効にする */
	filter?: LogEntryPredicate;
	save?: SaveLogExportFile;
};

/**
 * ログのエクスポート操作（要件 FR-040）。
 * 出力形式を選び、全件または現在の絞り込み条件で出力する。結果の記録はエクスポート処理側の Logger で行う。
 */
export function LogExportPanel({
	exporter,
	filter,
	save = downloadLogExportFile,
}: LogExportPanelProps) {
	const { t } = useI18n();
	const [format, setFormat] = useState<LogExportFormat>('json');
	const [state, setState] = useState<ExportState>({ status: 'idle' });

	const run = async (scopeFilter: LogEntryPredicate | undefined) => {
		setState({ status: 'running' });
		try {
			const file = await exporter.exportToFile({ format, filter: scopeFilter });
			save(file);
			setState({ status: 'done', count: file.exportedCount, fileName: file.fileName });
		} catch (error) {
			// 失敗はエクスポート処理で LOG_EXPORT_FAILED として記録済み。画面にはエラーコード付きで表示する
			console.error(`[${LOG_EXPORT_FAILED}] ログを出力できませんでした`, error);
			setState({ status: 'failed' });
		}
	};

	const running = state.status === 'running';

	return (
		<section aria-labelledby="log-export-title" className="mt-4 flex flex-col gap-4">
			<div>
				<h2 id="log-export-title" className="font-bold">
					{t('logs.export.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('logs.export.description')}</p>
			</div>

			<SelectField<LogExportFormat>
				label={t('logs.export.formatLabel')}
				value={format}
				disabled={running}
				options={LOG_EXPORT_FORMATS.map((value) => ({
					value,
					label: t(`logs.export.format.${value}`),
				}))}
				onChange={setFormat}
			/>

			<div className="flex flex-wrap gap-2">
				<Button disabled={running} onClick={() => void run(undefined)}>
					{t('logs.export.all')}
				</Button>
				<Button
					variant="secondary"
					disabled={running || filter === undefined}
					onClick={() => void run(filter)}
				>
					{t('logs.export.filtered')}
				</Button>
			</div>

			<p role="status" className="min-h-5">
				{running && t('logs.export.running')}
				{state.status === 'done' &&
					t('logs.export.done', { count: state.count, fileName: state.fileName })}
			</p>

			{state.status === 'failed' && (
				<ErrorNotice code={LOG_EXPORT_FAILED} detail={t('logs.export.failed')} />
			)}
		</section>
	);
}
