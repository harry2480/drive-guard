import { z } from 'zod';
import { type ErrorCode, isErrorCode } from '@/src/errors/error-codes';

/**
 * 診断結果の定義（要件 FR-024、UI-013、AC-050）。
 */

/** 診断結果の表示区分 */
const DIAGNOSTIC_STATUSES = ['PASS', 'WARN', 'FAIL', 'UNKNOWN'] as const;
const DiagnosticStatusSchema = z.enum(DIAGNOSTIC_STATUSES);
export type DiagnosticStatus = z.infer<typeof DiagnosticStatusSchema>;

/** 診断対象（要件 FR-024 の列挙順） */
export const DIAGNOSTIC_ITEM_IDS = [
	'EXTENSION_VERSION',
	'BROWSER_COMPATIBILITY',
	'CONTENT_SCRIPT',
	'SERVICE_WORKER',
	'ACCOUNT_IDENTIFICATION',
	'PROTECTION_RULES',
	'AUTHENTICATOR',
	'STORAGE',
	'LOG_STORAGE',
	'UI_ADAPTER',
] as const;
export type DiagnosticItemId = (typeof DIAGNOSTIC_ITEM_IDS)[number];

/** 結果の理由。画面の説明文の選択とログの context に使う */
const DIAGNOSTIC_REASONS = [
	/** 正常 */
	'OK',
	/** 診断に必要な接続先（Drive Adapter 等）が未接続のため判定できない */
	'NOT_CONNECTED',
	/** 制限時間内に結果が得られなかった */
	'TIMEOUT',
	/** 診断処理が例外で失敗した */
	'CHECK_FAILED',
	/** 診断処理が不正な結果を返した */
	'INVALID_RESULT',
	'INVALID_VERSION',
	'MISSING_FEATURES',
	'UNSUPPORTED_BROWSER',
	'SETUP_REQUIRED',
	'STATE_INITIALIZING',
	'STATE_DEGRADED',
	'STATE_ERROR',
	'DUPLICATE_RULES',
	'REVISION_INCONSISTENT',
	'NO_CREDENTIAL',
	'WEBAUTHN_UNAVAILABLE',
	'READ_BACK_MISMATCH',
	'LOG_ROTATION_REQUIRED',
] as const;
const DiagnosticReasonSchema = z.enum(DIAGNOSTIC_REASONS);
type DiagnosticReason = z.infer<typeof DiagnosticReasonSchema>;

/** 表示・記録してよい補足情報の最大長。個人を識別できる情報は入れない */
const MAX_DIAGNOSTIC_DETAIL_LENGTH = 200;

/** 各診断処理が返す結果。差し替え可能な診断処理の戻り値も検証してから使う */
export const DiagnosticFindingSchema = z.strictObject({
	status: DiagnosticStatusSchema,
	reason: DiagnosticReasonSchema,
	/** 補足情報（バージョン、件数など）。個人を識別できる情報は入れない */
	detail: z.string().max(MAX_DIAGNOSTIC_DETAIL_LENGTH).nullable().optional(),
	errorCode: z.custom<ErrorCode>(isErrorCode).nullable().optional(),
});
export type DiagnosticFinding = z.infer<typeof DiagnosticFindingSchema>;

/** 1項目の診断処理 */
export type DiagnosticCheck = () => Promise<DiagnosticFinding>;

/** 診断対象ごとの診断処理。すべての診断対象を持つことを型で保証する */
export type DiagnosticChecks = Readonly<Record<DiagnosticItemId, DiagnosticCheck>>;

export type DiagnosticItemResult = {
	readonly id: DiagnosticItemId;
	readonly status: DiagnosticStatus;
	readonly reason: DiagnosticReason;
	readonly detail: string | null;
	readonly errorCode: ErrorCode | null;
	readonly durationMs: number;
};

export type DiagnosticReport = {
	/** 開始・終了時刻（ISO 8601） */
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly durationMs: number;
	/** 全体の結果。最も深刻な項目の結果 */
	readonly overall: DiagnosticStatus;
	readonly items: readonly DiagnosticItemResult[];
};

/** 深刻度の順（大きいほど深刻）。判定できない項目は正常とみなさない */
const SEVERITY: Readonly<Record<DiagnosticStatus, number>> = {
	PASS: 0,
	UNKNOWN: 1,
	WARN: 2,
	FAIL: 3,
};

/** 全体の結果を求める。FAIL > WARN > UNKNOWN > PASS の順に深刻な結果を採る。項目がなければ UNKNOWN */
export const summarizeDiagnosticStatus = (
	statuses: readonly DiagnosticStatus[],
): DiagnosticStatus => {
	if (statuses.length === 0) {
		return 'UNKNOWN';
	}
	return statuses.reduce((worst, status) => (SEVERITY[status] > SEVERITY[worst] ? status : worst));
};

export const pass = (detail: string | null = null): DiagnosticFinding => ({
	status: 'PASS',
	reason: 'OK',
	detail,
});
