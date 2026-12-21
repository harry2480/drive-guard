import { normalizeError } from '@/src/errors/normalize-error';
import {
	DIAGNOSTIC_ITEM_IDS,
	type DiagnosticChecks,
	type DiagnosticFinding,
	DiagnosticFindingSchema,
	type DiagnosticItemId,
	type DiagnosticItemResult,
	type DiagnosticReport,
	type DiagnosticStatus,
	summarizeDiagnosticStatus,
} from '@/src/diagnostics/diagnostic-result';
import type { LogInput, Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { LogLevel, ResultType } from '@/src/schemas/enums';

/**
 * 診断処理（Diagnostics Manager、要件 FR-024・AC-050）。
 *
 * 診断対象を順に1つずつ実行し、PASS・WARN・FAIL・UNKNOWN で結果をまとめる。
 * 診断処理が例外を投げた場合は FAIL、制限時間を超えた場合は UNKNOWN とし、残りの項目の診断を続ける。
 * 診断の開始、各項目の結果と処理時間、終了結果を共通 Logger で記録する。
 * 診断はファイルの削除や Drive の操作を行わない（各診断処理は読み取りと自身の確認用データの書き込みだけを行う）。
 */

/** 診断のログイベント名 */
export const DIAGNOSTICS_EVENTS = {
	started: 'diagnostics.started',
	itemCompleted: 'diagnostics.item_completed',
	completed: 'diagnostics.completed',
} as const;

/** 1項目の診断の制限時間の既定値 */
const DEFAULT_DIAGNOSTIC_TIMEOUT_MS = 10_000;

export type DiagnosticsRunner = {
	/** 診断を実行する。個々の診断処理の失敗では reject しない */
	run(): Promise<DiagnosticReport>;
};

export type DiagnosticsRunnerDependencies = {
	readonly checks: DiagnosticChecks;
	readonly logger: Pick<Logger, 'log' | 'startTrace'>;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	readonly timeoutMs?: number;
};

const RESULT_BY_STATUS: Readonly<Record<DiagnosticStatus, Exclude<ResultType, 'STARTED'>>> = {
	PASS: 'SUCCESS',
	WARN: 'SUCCESS',
	UNKNOWN: 'UNKNOWN',
	FAIL: 'FAILURE',
};

const LEVEL_BY_STATUS: Readonly<Record<DiagnosticStatus, LogLevel>> = {
	PASS: 'INFO',
	WARN: 'WARN',
	UNKNOWN: 'WARN',
	FAIL: 'ERROR',
};

/** 診断処理の結果と、FAIL の原因になった例外 */
type CheckOutcome = { readonly finding: DiagnosticFinding; readonly error?: unknown };

const TIMED_OUT = Symbol('timeout');

const runWithTimeout = async (
	check: () => Promise<DiagnosticFinding>,
	timeoutMs: number,
): Promise<DiagnosticFinding | typeof TIMED_OUT> => {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
		timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
	});
	try {
		return await Promise.race([check(), timeout]);
	} finally {
		clearTimeout(timer);
	}
};

const runCheck = async (
	check: () => Promise<DiagnosticFinding>,
	timeoutMs: number,
): Promise<CheckOutcome> => {
	let raw: unknown;
	try {
		raw = await runWithTimeout(check, timeoutMs);
	} catch (error) {
		// 例外は FAIL として結果に残し、ログに error として記録する（握りつぶさない）
		const { code } = normalizeError(error);
		return { finding: { status: 'FAIL', reason: 'CHECK_FAILED', errorCode: code }, error };
	}
	if (raw === TIMED_OUT) {
		return { finding: { status: 'UNKNOWN', reason: 'TIMEOUT' } };
	}
	const parsed = DiagnosticFindingSchema.safeParse(raw);
	if (!parsed.success) {
		return {
			finding: { status: 'FAIL', reason: 'INVALID_RESULT', errorCode: 'UNKNOWN_ERROR' },
		};
	}
	return { finding: parsed.data };
};

export const createDiagnosticsRunner = ({
	checks,
	logger,
	now,
	timeoutMs = DEFAULT_DIAGNOSTIC_TIMEOUT_MS,
}: DiagnosticsRunnerDependencies): DiagnosticsRunner => {
	/** ログの記録に失敗しても診断は続ける。ログ保存の異常は LOG_STORAGE の診断結果に表れる */
	const record = async (input: LogInput): Promise<void> => {
		try {
			await logger.log(input);
		} catch (error) {
			console.error('[LOG_PERSIST_FAILED] 診断のログを記録できませんでした', {
				event: input.event,
				error,
			});
		}
	};

	const runItem = async (
		id: DiagnosticItemId,
		trace: TraceContext,
	): Promise<DiagnosticItemResult> => {
		const startedAt = now();
		const { finding, error } = await runCheck(checks[id], timeoutMs);
		const result: DiagnosticItemResult = {
			id,
			status: finding.status,
			reason: finding.reason,
			detail: finding.detail ?? null,
			errorCode: finding.errorCode ?? null,
			durationMs: Math.max(0, now() - startedAt),
		};
		await record({
			level: LEVEL_BY_STATUS[result.status],
			category: 'DIAGNOSTICS',
			event: DIAGNOSTICS_EVENTS.itemCompleted,
			message: `Diagnostic item ${id}: ${result.status}`,
			result: RESULT_BY_STATUS[result.status],
			trace,
			durationMs: result.durationMs,
			// SUCCESS のログにはエラーコードを付けられないため、WARN・PASS ではコードを context に残す
			...(result.status === 'FAIL' || result.status === 'UNKNOWN'
				? { error, errorCode: result.errorCode ?? undefined }
				: {}),
			context: {
				item: id,
				status: result.status,
				reason: result.reason,
				detail: result.detail,
				...(result.status === 'PASS' || result.status === 'WARN'
					? { relatedErrorCode: result.errorCode }
					: {}),
			},
		});
		return result;
	};

	const run = async (): Promise<DiagnosticReport> => {
		const trace = logger.startTrace();
		const startedAt = now();
		await record({
			level: 'INFO',
			category: 'DIAGNOSTICS',
			event: DIAGNOSTICS_EVENTS.started,
			message: 'Diagnostics started',
			result: 'STARTED',
			trace,
			context: { itemCount: DIAGNOSTIC_ITEM_IDS.length },
		});

		const items: DiagnosticItemResult[] = [];
		for (const id of DIAGNOSTIC_ITEM_IDS) {
			// 診断処理どうしが同じストレージを使うため、並行させずに1つずつ実行する
			items.push(await runItem(id, trace));
		}

		const finishedAt = now();
		const overall = summarizeDiagnosticStatus(items.map((item) => item.status));
		const durationMs = Math.max(0, finishedAt - startedAt);
		const count = (status: DiagnosticStatus) =>
			items.filter((item) => item.status === status).length;
		await record({
			level: LEVEL_BY_STATUS[overall],
			category: 'DIAGNOSTICS',
			event: DIAGNOSTICS_EVENTS.completed,
			message: `Diagnostics completed: ${overall}`,
			result: RESULT_BY_STATUS[overall],
			trace,
			durationMs,
			context: {
				overall,
				passCount: count('PASS'),
				warnCount: count('WARN'),
				failCount: count('FAIL'),
				unknownCount: count('UNKNOWN'),
				failedItems: items.filter((item) => item.status === 'FAIL').map((item) => item.id),
			},
		});

		return {
			startedAt: new Date(startedAt).toISOString(),
			finishedAt: new Date(finishedAt).toISOString(),
			durationMs,
			overall,
			items,
		};
	};

	return { run };
};
