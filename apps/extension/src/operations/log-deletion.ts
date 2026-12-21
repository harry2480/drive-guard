import { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { DeleteLogsInRange, LogTimestampRange } from '@/src/logging/indexed-db-log-deleter';
import type { LogContext } from '@/src/logging/log-context';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type {
	SettingsChangeAuthorization,
	SettingsChangeGate,
	SettingsChangeGateResult,
} from '@/src/operations/settings-change-gate';
import type {
	SettingsChange,
	SettingsChangeScope,
} from '@/src/protection/evaluate-settings-change';
import { TimestampSchema } from '@/src/schemas/common';
import type { LogLevel, ResultType } from '@/src/schemas/enums';

/**
 * ログの手動削除（要件 FR-042、AC-064）。
 *
 * - 削除は設定変更の認証ゲート（#47）を DELETE_LOGS として通し、認証許可を消費できた場合だけ行う。
 *   認証許可が渡されない場合は削除せず `auth_required` と認証許可を紐付ける範囲を返す
 * - 削除対象期間・削除件数・実行日時・実行結果を、削除の後に新しいログ（LOG_DELETION_EVENT）として記録する。
 *   認証待ち・拒否・失敗の場合も結果を記録する
 * - 削除の上限は実行日時の直前までとする。この削除処理自身の開始ログ（ゲートの記録）を消さないため
 *
 * 入力の期間は Zod で検証し、不正な場合は削除しない（Fail Closed）。
 */

/** 削除結果を記録するログのイベント名 */
export const LOG_DELETION_EVENT = 'log.manual_delete';

/** 期間の入力。日時は UTC の ISO 8601 文字列で、from・to とも境界を含む。null はその側を制限しない */
const LogDeletionRangeSchema = z
	.object({
		from: TimestampSchema.nullable(),
		to: TimestampSchema.nullable(),
	})
	.refine((range) => !(range.from !== null && range.to !== null && range.from > range.to), {
		message: 'from must not be later than to',
		path: ['to'],
	});

export type LogDeletionRequest = {
	/** 削除対象期間。外部入力として Zod で検証する */
	readonly range: unknown;
	/** 追加認証で得た認証許可。未認証の場合は null */
	readonly authorization: SettingsChangeAuthorization | null;
	readonly trace?: TraceContext | null;
};

export type LogDeletionResult =
	| {
			readonly status: 'deleted';
			/** 実際に削除した期間（上限は実行日時の直前に切り詰める） */
			readonly range: LogTimestampRange;
			readonly deletedCount: number;
			readonly executedAt: string;
	  }
	/** 追加認証が必要。削除していない。scope は認証許可を紐付ける範囲 */
	| { readonly status: 'auth_required'; readonly scope: SettingsChangeScope }
	/** 入力不正や認証許可の不一致で拒否した。削除していない */
	| { readonly status: 'rejected'; readonly errorCode: ErrorCode };

export type LogDeletionService = {
	/**
	 * 期間内のログを削除する。削除処理が失敗した場合は結果を記録してからそのエラーで reject する。
	 * 結果ログを記録できない場合も reject する。
	 */
	deleteLogs(request: LogDeletionRequest): Promise<LogDeletionResult>;
};

export type LogDeletionServiceDependencies = {
	readonly gate: SettingsChangeGate;
	/** 期間内のログを削除する。本番は IndexedDB、テストではフェイクに差し替える */
	readonly deleteLogsInRange: DeleteLogsInRange;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
};

const DELETE_LOGS_CHANGE: SettingsChange = { kind: 'DELETE_LOGS' };

/** 比較を文字列順で行うため、`toISOString` の形式（ミリ秒・Z 付き）にそろえる */
const normalizeTimestamp = (value: string | null): string | null =>
	value === null ? null : new Date(value).toISOString();

/** 上限を実行日時の直前に切り詰める */
const capRange = (range: LogTimestampRange, executedAtMs: number): LogTimestampRange => {
	const cap = new Date(executedAtMs - 1).toISOString();
	return { from: range.from, to: range.to === null || range.to > cap ? cap : range.to };
};

const isEmptyRange = (range: LogTimestampRange): boolean =>
	range.from !== null && range.to !== null && range.from > range.to;

type ResultRecord = {
	readonly result: Exclude<ResultType, 'STARTED'>;
	readonly level: LogLevel;
	readonly message: string;
	readonly range: LogTimestampRange | null;
	readonly deletedCount: number;
	readonly error?: unknown;
	readonly errorCode?: ErrorCode;
	readonly reason?: string;
};

export const createLogDeletionService = (
	deps: LogDeletionServiceDependencies,
): LogDeletionService => {
	const { gate, deleteLogsInRange, logger, now } = deps;

	const deleteLogs = async (request: LogDeletionRequest): Promise<LogDeletionResult> => {
		const trace = request.trace ?? logger.startTrace();
		const executedAtMs = now();
		const executedAt = new Date(executedAtMs).toISOString();

		const record = async (input: ResultRecord): Promise<void> => {
			const context: LogContext = {
				rangeFrom: input.range?.from ?? null,
				rangeTo: input.range?.to ?? null,
				deletedCount: input.deletedCount,
				executedAt,
				...(input.reason === undefined ? {} : { reason: input.reason }),
			};
			await logger.log({
				level: input.level,
				category: 'LOGGING',
				event: LOG_DELETION_EVENT,
				message: input.message,
				operation: 'DELETE_LOGS',
				result: input.result,
				error: input.error,
				errorCode: input.errorCode,
				context,
				trace,
			});
		};

		const parsed = LogDeletionRangeSchema.safeParse(request.range);
		if (!parsed.success) {
			// 判定できない入力は削除しない。設定変更ゲートの入力不正と同じエラーコードにする
			const errorCode: ErrorCode = 'PROTECTION_UNKNOWN';
			await record({
				result: 'BLOCKED',
				level: 'WARN',
				message: '削除対象期間が不正なためログを削除しませんでした',
				range: null,
				deletedCount: 0,
				errorCode,
				reason: 'invalid_range',
			});
			return { status: 'rejected', errorCode };
		}
		const range = capRange(
			{ from: normalizeTimestamp(parsed.data.from), to: normalizeTimestamp(parsed.data.to) },
			executedAtMs,
		);

		let gateResult: SettingsChangeGateResult<number>;
		try {
			gateResult = await gate.apply<number>(
				DELETE_LOGS_CHANGE,
				request.authorization,
				() => (isEmptyRange(range) ? Promise.resolve(0) : deleteLogsInRange(range)),
				trace,
			);
		} catch (error) {
			try {
				await record({
					result: 'FAILURE',
					level: 'ERROR',
					message: 'ログの削除に失敗しました',
					range,
					deletedCount: 0,
					error,
					errorCode: 'STORAGE_WRITE_FAILED',
				});
			} catch (logError) {
				throw new AppError('LOG_PERSIST_FAILED', 'Failed to record log deletion failure', {
					cause: new AggregateError([error, logError], 'Log deletion and its record failed'),
				});
			}
			throw error;
		}

		switch (gateResult.status) {
			case 'applied': {
				const deletedCount = gateResult.value;
				await record({
					result: 'SUCCESS',
					level: 'INFO',
					message: `ログを ${deletedCount} 件削除しました`,
					range,
					deletedCount,
				});
				return { status: 'deleted', range, deletedCount, executedAt };
			}
			case 'auth_required':
				await record({
					result: 'BLOCKED',
					level: 'INFO',
					message: 'ログの削除には追加認証が必要です',
					range,
					deletedCount: 0,
					reason: 'auth_required',
				});
				return { status: 'auth_required', scope: gateResult.evaluation.scope };
			case 'rejected':
				await record({
					result: 'BLOCKED',
					level: 'WARN',
					message: 'ログの削除を拒否しました',
					range,
					deletedCount: 0,
					errorCode: gateResult.errorCode,
				});
				return { status: 'rejected', errorCode: gateResult.errorCode };
		}
	};

	return { deleteLogs };
};
