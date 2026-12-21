import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { downloadLogExportFile } from '@/src/components/log-export-panel';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { MessageKey } from '@/src/i18n/messages';
import type {
	ImportRejectionReason,
	ImportSummary,
	ProtectionSettingsExportFile,
	ProtectionSettingsTransfer,
} from '@/src/operations/protection-settings-transfer';
import type { SettingsChangeAuthorization } from '@/src/operations/settings-change-gate';
import type { SettingsChangeScope } from '@/src/protection/evaluate-settings-change';
import { useId, useState } from 'react';

/** 生成したエクスポートファイルを保存させる。既定は Blob URL によるダウンロード（downloads 権限は使わない） */
type SaveProtectionSettingsFile = (file: ProtectionSettingsExportFile) => void;

/**
 * 保護を縮小するインポートの追加認証を求め、得た認証許可を返す。キャンセルされた場合は null。
 * 追加認証画面（UI-007）と接続する箇所で渡す
 */
type RequestImportAuthorization = (
	scope: SettingsChangeScope,
) => Promise<SettingsChangeAuthorization | null>;

type ExportState =
	| { readonly status: 'idle' }
	| { readonly status: 'running' }
	| { readonly status: 'done'; readonly count: number; readonly fileName: string }
	| { readonly status: 'failed'; readonly code: ErrorCode };

type ImportState =
	| { readonly status: 'idle' }
	| { readonly status: 'running' }
	| { readonly status: 'applied'; readonly summary: ImportSummary }
	| { readonly status: 'invalid'; readonly reason: ImportRejectionReason }
	| { readonly status: 'auth_required'; readonly weakenedCount: number }
	/** 認証のキャンセル・認証許可の不一致などで適用しなかった */
	| { readonly status: 'not_applied'; readonly code: ErrorCode }
	/** 適用中に失敗した。一部だけ反映されている可能性がある */
	| { readonly status: 'failed'; readonly code: ErrorCode };

const REJECTION_MESSAGE_KEYS: Record<ImportRejectionReason, MessageKey> = {
	invalid_json: 'transfer.import.invalid.invalid_json',
	invalid_format: 'transfer.import.invalid.invalid_format',
	unsupported_version: 'transfer.import.invalid.unsupported_version',
	invalid_schema: 'transfer.import.invalid.invalid_schema',
	too_large: 'transfer.import.invalid.too_large',
};

type ProtectionSettingsTransferPanelProps = {
	/** インポート・エクスポート処理。本番はストレージ実装、テストではフェイクに差し替える */
	transfer: ProtectionSettingsTransfer;
	save?: SaveProtectionSettingsFile;
	/** 未指定の場合、保護を縮小するインポートは適用せず、追加認証が必要であることを表示する */
	requestAuthorization?: RequestImportAuthorization;
};

/**
 * 保護設定のインポート・エクスポート画面（UI-014、要件 FR-022、AC-072〜AC-075）。
 * 処理結果の記録は transfer 側の Logger で行う。
 */
export function ProtectionSettingsTransferPanel({
	transfer,
	save = downloadLogExportFile,
	requestAuthorization,
}: ProtectionSettingsTransferPanelProps) {
	const { t } = useI18n();
	const fileInputId = useId();
	const [exportState, setExportState] = useState<ExportState>({ status: 'idle' });
	const [importState, setImportState] = useState<ImportState>({ status: 'idle' });
	const [file, setFile] = useState<File | null>(null);

	const runExport = async () => {
		setExportState({ status: 'running' });
		try {
			const exported = await transfer.exportToFile();
			save(exported);
			setExportState({ status: 'done', count: exported.count, fileName: exported.fileName });
		} catch (error) {
			// 失敗はエクスポート処理で記録済み。画面にはエラーコード付きで表示する
			const code = normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' }).code;
			console.error(`[${code}] 保護設定をエクスポートできませんでした`, error);
			setExportState({ status: 'failed', code });
		}
	};

	const runImport = async (selected: File) => {
		setImportState({ status: 'running' });
		try {
			let result = await transfer.importFromFile(selected, null);
			if (result.status === 'auth_required' && requestAuthorization !== undefined) {
				const authorization = await requestAuthorization(result.scope);
				if (authorization === null) {
					setImportState({ status: 'not_applied', code: 'AUTH_CANCELLED' });
					return;
				}
				result = await transfer.importFromFile(selected, authorization);
			}
			switch (result.status) {
				case 'applied':
					setImportState({ status: 'applied', summary: result.summary });
					return;
				case 'invalid':
					setImportState({ status: 'invalid', reason: result.reason });
					return;
				case 'auth_required':
					setImportState({ status: 'auth_required', weakenedCount: result.weakenedCount });
					return;
				case 'rejected':
					setImportState({ status: 'not_applied', code: result.errorCode });
					return;
			}
		} catch (error) {
			// 失敗はインポート処理で記録済み。画面にはエラーコード付きで表示する
			const code = normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' }).code;
			console.error(`[${code}] 保護設定をインポートできませんでした`, error);
			setImportState({ status: 'failed', code });
		}
	};

	const exporting = exportState.status === 'running';
	const importing = importState.status === 'running';

	return (
		<section aria-labelledby="settings-transfer-title" className="mt-4 flex flex-col gap-6">
			<h2 id="settings-transfer-title" className="text-lg font-bold">
				{t('transfer.title')}
			</h2>

			<section aria-labelledby="settings-export-title" className="flex flex-col gap-3">
				<div>
					<h3 id="settings-export-title" className="font-bold">
						{t('transfer.export.title')}
					</h3>
					<p className="text-gray-600 dark:text-gray-400">{t('transfer.export.description')}</p>
				</div>
				<div>
					<Button disabled={exporting} onClick={() => void runExport()}>
						{t('transfer.export.run')}
					</Button>
				</div>
				<p role="status" className="min-h-5">
					{exporting && t('transfer.export.running')}
					{exportState.status === 'done' &&
						t('transfer.export.done', {
							count: exportState.count,
							fileName: exportState.fileName,
						})}
				</p>
				{exportState.status === 'failed' && (
					<ErrorNotice code={exportState.code} detail={t('transfer.export.failed')} />
				)}
			</section>

			<section aria-labelledby="settings-import-title" className="flex flex-col gap-3">
				<div>
					<h3 id="settings-import-title" className="font-bold">
						{t('transfer.import.title')}
					</h3>
					<p className="text-gray-600 dark:text-gray-400">{t('transfer.import.description')}</p>
				</div>
				<div className="flex flex-col gap-1">
					<label htmlFor={fileInputId} className="font-medium">
						{t('transfer.import.fileLabel')}
					</label>
					<input
						id={fileInputId}
						type="file"
						accept="application/json,.json"
						disabled={importing}
						onChange={(event) => {
							setFile(event.target.files?.[0] ?? null);
							setImportState({ status: 'idle' });
						}}
						className="rounded border border-gray-400 bg-white px-2 py-1 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:focus-visible:outline-blue-300"
					/>
				</div>
				<div>
					<Button
						disabled={importing || file === null}
						onClick={() => file && void runImport(file)}
					>
						{t('transfer.import.run')}
					</Button>
				</div>
				<p role="status" className="min-h-5">
					{importing && t('transfer.import.running')}
					{importState.status === 'applied' &&
						t('transfer.import.done', {
							added: importState.summary.added,
							updated: importState.summary.updated,
							unchanged: importState.summary.unchanged,
							skipped: importState.summary.skipped,
						})}
				</p>
				{importState.status === 'auth_required' && (
					<div
						role="alert"
						className="flex flex-col gap-1 rounded border border-amber-700 bg-amber-50 p-3 text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100"
					>
						<p className="flex items-center gap-1 font-bold">
							<span aria-hidden="true">⚠</span>
							{t('transfer.import.authRequired.title')}
						</p>
						<p>{t('transfer.import.authRequired.detail', { count: importState.weakenedCount })}</p>
					</div>
				)}
				{importState.status === 'invalid' && (
					<ErrorNotice
						code="IMPORT_VALIDATION_FAILED"
						detail={t(REJECTION_MESSAGE_KEYS[importState.reason])}
					/>
				)}
				{importState.status === 'not_applied' && (
					<ErrorNotice code={importState.code} detail={t('transfer.import.notApplied')} />
				)}
				{importState.status === 'failed' && (
					<ErrorNotice code={importState.code} detail={t('transfer.import.failed')} />
				)}
			</section>
		</section>
	);
}
