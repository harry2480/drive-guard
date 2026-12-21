import type { DiagnosticCheck, DiagnosticFinding } from '@/src/diagnostics/diagnostic-result';

/**
 * Google Drive の実画面を使う診断項目（要件 FR-024）の差し替え口。
 *
 * Content Script の動作状態、アカウント識別状態、UI アダプターの動作状態は、Drive を開いたタブの
 * Content Script と Drive Adapter から状態を取得して判定する。Drive Adapter（src/adapters/google-drive/）の
 * 実装後に、この型を満たす実装を createExtensionPageDiagnostics に渡して接続する。
 */
export type DriveAdapterDiagnostics = {
	readonly checkContentScript: DiagnosticCheck;
	readonly checkAccountIdentification: DiagnosticCheck;
	readonly checkUiAdapter: DiagnosticCheck;
};

const notConnected = (): Promise<DiagnosticFinding> =>
	Promise.resolve({ status: 'UNKNOWN', reason: 'NOT_CONNECTED' });

/** Drive Adapter が未接続の間に使う実装。判定できないため UNKNOWN を返す（PASS にしない） */
export const UNCONNECTED_DRIVE_ADAPTER_DIAGNOSTICS: DriveAdapterDiagnostics = {
	checkContentScript: notConnected,
	checkAccountIdentification: notConnected,
	checkUiAdapter: notConnected,
};
