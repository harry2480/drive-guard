import type { ErrorCode } from '@/src/errors/error-codes';
import type { RequestPayload } from '@/src/messaging/message-contract';
import type {
	OperationOutcomeResult,
	TerminalOperationStatus,
} from '@/src/operations/operation-record-manager';

/**
 * Content Script から報告された実行結果の扱い（要件 7.3 の 19、7.5、FR-034）。
 *
 * 「操作を許可した」ことと「Drive 上で操作が完了した」ことを区別し、十分な証拠がない結果を成功にしない。
 * - 同じドキュメントから、許可したすべての対象について成功が報告された場合だけ COMPLETED とする
 *   （報告上の成功。最終結果は operation-result-verification.ts で Drive 上の観測から確認する）
 * - 失敗・キャンセルの報告はそのまま記録する
 * - それ以外（対象の不足・別ドキュメント・確認不能などの報告）は UNKNOWN（OPERATION_RESULT_UNKNOWN）とする
 *
 * 画面の変化や trashed 情報による確認は operation-result-verification.ts で行う。副作用のない純粋関数。
 */

/** 実行結果の確認方法（FR-027） */
export const REPORTED_RESULT_METHOD = 'CONTENT_SCRIPT_REPORT';

export type ReportedResultInput = {
	/** 実行を許可した対象リソース */
	readonly expectedResourceIds: readonly string[];
	/** 報告が、許可したときと同じドキュメントから届いたか */
	readonly sameDocument: boolean;
	readonly report: RequestPayload<'OPERATION_RESULT'>;
};

export type ReportedResultAssessment = {
	readonly status: Extract<
		TerminalOperationStatus,
		'COMPLETED' | 'FAILED' | 'CANCELLED' | 'UNKNOWN'
	>;
	readonly result: OperationOutcomeResult;
	readonly errorCode: ErrorCode | null;
	readonly verificationMethod: string;
	readonly message: string;
};

export const assessReportedResult = (input: ReportedResultInput): ReportedResultAssessment => {
	const { report } = input;
	const base = { verificationMethod: REPORTED_RESULT_METHOD };
	switch (report.result) {
		case 'SUCCESS': {
			const reported = new Set(report.resourceIds);
			const covered = input.expectedResourceIds.every((id) => reported.has(id));
			if (input.sameDocument && covered) {
				return {
					...base,
					status: 'COMPLETED',
					result: 'SUCCESS',
					errorCode: null,
					message: '操作の完了を確認しました',
				};
			}
			return {
				...base,
				status: 'UNKNOWN',
				result: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
				message: '成功の報告に十分な証拠がないため結果を確認できませんでした',
			};
		}
		case 'FAILURE':
			return {
				...base,
				status: 'FAILED',
				result: 'FAILURE',
				errorCode: 'OPERATION_REPLAY_FAILED',
				message: '操作の実行に失敗しました',
			};
		case 'CANCELLED':
			return {
				...base,
				status: 'CANCELLED',
				result: 'CANCELLED',
				errorCode: null,
				message: '操作は実行前にキャンセルされました',
			};
		default:
			return {
				...base,
				status: 'UNKNOWN',
				result: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
				message: '操作の実行結果を確認できませんでした',
			};
	}
};
