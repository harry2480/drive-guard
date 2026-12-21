import { AppError } from '@/src/errors/app-error';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { OperationStatus, OperationType, ResultType } from '@/src/schemas/enums';
import type { OperationRecord } from '@/src/schemas/operation-record';
import type { DataStore } from '@/src/storage/data-store';

/**
 * 操作記録（OperationRecord、要件 12.8）の管理（要件 FR-026・FR-033、AC-047）。
 *
 * - 主要な処理の開始時に記録を作り、終了時に結果を更新する
 * - 終了状態にならないまま残った記録は、ブラウザの強制終了などで中断された処理とみなす
 * - 起動時に未完了の記録を INTERRUPTED に更新し、PROCESS_INTERRUPTED としてログに記録する
 *
 * 操作状態の遷移規則は操作処理フロー（#48）で管理する。ここでは終了済みの記録を更新しないことだけを保証する。
 */

/** 操作の終了状態（要件 7.4）。これ以外の状態の記録は未完了として扱う */
export const TERMINAL_OPERATION_STATUSES = [
	'COMPLETED',
	'DENIED',
	'CANCELLED',
	'FAILED',
	'EXPIRED',
	'INTERRUPTED',
	'UNKNOWN',
] as const satisfies readonly OperationStatus[];
export type TerminalOperationStatus = (typeof TERMINAL_OPERATION_STATUSES)[number];
export type ActiveOperationStatus = Exclude<OperationStatus, TerminalOperationStatus>;

/** 終了時の結果種別。開始・再試行は終了結果にならない */
export type OperationOutcomeResult = Exclude<ResultType, 'STARTED' | 'RETRYING'>;

export const isTerminalOperationStatus = (
	status: OperationStatus,
): status is TerminalOperationStatus =>
	(TERMINAL_OPERATION_STATUSES as readonly OperationStatus[]).includes(status);

/** 中断検知のログイベント名 */
export const OPERATION_RECORD_EVENTS = {
	interrupted: 'operation.interrupted',
	recovery: 'operation.interrupted_recovery',
} as const;

export type StartOperationInput = {
	readonly operation: OperationType;
	readonly accountId: string | null;
	readonly resourceIds: readonly string[];
	/** 一連の操作の Trace。記録には traceId を保存する */
	readonly trace: TraceContext;
	/** 開始時の状態。既定は DETECTED */
	readonly status?: ActiveOperationStatus;
};

export type CompleteOperationInput = {
	readonly status: TerminalOperationStatus;
	readonly result: OperationOutcomeResult;
};

/** track に渡す処理の戻り値。成功が確認できない場合に SUCCESS を返さない（FR-034） */
export type OperationTaskResult<T> = {
	readonly outcome: CompleteOperationInput;
	readonly value: T;
};

export type OperationRecordManager = {
	/** 操作記録を作成して保存する */
	start(input: StartOperationInput): Promise<OperationRecord>;
	/** 処理中の状態を更新する。終了済みの記録は更新できない */
	updateStatus(
		id: string,
		status: ActiveOperationStatus,
		trace?: TraceContext | null,
	): Promise<OperationRecord>;
	/** 終了状態と結果を記録する。終了済みの記録は更新できない */
	complete(
		id: string,
		input: CompleteOperationInput,
		trace?: TraceContext | null,
	): Promise<OperationRecord>;
	/**
	 * 操作記録を開始してから task を実行し、task が返した終了状態・結果で記録を更新する。
	 * task が失敗した場合は FAILED・FAILURE を記録してから同じエラーで reject する。
	 */
	track<T>(
		input: StartOperationInput,
		task: (record: OperationRecord) => Promise<OperationTaskResult<T>>,
	): Promise<T>;
	/**
	 * 起動時に呼ぶ。未完了の記録を INTERRUPTED に更新し、1件ごとに PROCESS_INTERRUPTED としてログに記録する。
	 * 更新した記録を返す。
	 */
	recoverInterrupted(trace?: TraceContext | null): Promise<OperationRecord[]>;
};

export type OperationRecordManagerDependencies = {
	readonly store: DataStore;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
};

const ACTIVE_OPERATION_STATUSES: readonly ActiveOperationStatus[] = [
	'DETECTED',
	'BLOCKED_PENDING',
	'RESOLVING',
	'EVALUATING',
	'AUTH_REQUIRED',
	'AUTHENTICATING',
	'AUTHORIZED',
	'EXECUTING',
	'VERIFYING',
];

export const createOperationRecordManager = (
	deps: OperationRecordManagerDependencies,
): OperationRecordManager => {
	const { store, logger, now, generateId } = deps;
	const timestamp = () => new Date(now()).toISOString();

	/** 記録を読み込み、終了済みでないことを確認してから更新する（1つのトランザクションで行う） */
	const updateActive = (
		id: string,
		change: (record: OperationRecord) => OperationRecord,
		trace: TraceContext | null | undefined,
	): Promise<OperationRecord> =>
		store.transaction(
			['operationRecords'],
			async (tables) => {
				const record = await tables.operationRecords.get(id);
				if (record === undefined) {
					throw new AppError('OPERATION_RESULT_UNKNOWN', 'Operation record not found');
				}
				if (isTerminalOperationStatus(record.status)) {
					throw new AppError(
						'OPERATION_RESULT_UNKNOWN',
						`Operation record already ended: ${record.status}`,
					);
				}
				const updated = change(record);
				await tables.operationRecords.put(updated);
				return updated;
			},
			trace,
		);

	const start = async (input: StartOperationInput): Promise<OperationRecord> => {
		const startedAt = timestamp();
		const record: OperationRecord = {
			id: generateId(),
			traceId: input.trace.traceId,
			accountId: input.accountId,
			operation: input.operation,
			resourceIds: [...input.resourceIds],
			status: input.status ?? 'DETECTED',
			startedAt,
			completedAt: null,
			lastUpdatedAt: startedAt,
			result: 'STARTED',
		};
		await store.put('operationRecords', record, input.trace);
		return record;
	};

	const updateStatus = (id: string, status: ActiveOperationStatus, trace?: TraceContext | null) =>
		updateActive(id, (record) => ({ ...record, status, lastUpdatedAt: timestamp() }), trace);

	const complete = (id: string, input: CompleteOperationInput, trace?: TraceContext | null) =>
		updateActive(
			id,
			(record) => {
				const completedAt = timestamp();
				return {
					...record,
					status: input.status,
					result: input.result,
					completedAt,
					lastUpdatedAt: completedAt,
				};
			},
			trace,
		);

	const recoverInterrupted = async (trace?: TraceContext | null): Promise<OperationRecord[]> => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'RECOVERY',
			event: OPERATION_RECORD_EVENTS.recovery,
			message: '前回実行時の未完了処理を確認します',
			parent: trace,
		});
		let interrupted: { readonly previous: OperationRecord; readonly record: OperationRecord }[];
		try {
			interrupted = await store.transaction(
				['operationRecords'],
				async (tables) => {
					const pending: OperationRecord[] = [];
					for (const status of ACTIVE_OPERATION_STATUSES) {
						pending.push(...(await tables.operationRecords.getByIndex('status', status)));
					}
					const detectedAt = timestamp();
					const updated = pending.map((previous) => ({
						previous,
						record: {
							...previous,
							status: 'INTERRUPTED',
							result: 'INTERRUPTED',
							completedAt: detectedAt,
							lastUpdatedAt: detectedAt,
						} satisfies OperationRecord,
					}));
					await tables.operationRecords.bulkPut(updated.map(({ record }) => record));
					return updated;
				},
				span.context,
			);
		} catch (error) {
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: '未完了処理の確認に失敗しました',
				error,
			});
			throw error;
		}

		for (const { previous, record } of interrupted) {
			// 中断された操作と同じ Trace ID で記録し、操作の追跡から辿れるようにする（FR-033）
			await logger.log({
				level: 'WARN',
				category: 'RECOVERY',
				event: OPERATION_RECORD_EVENTS.interrupted,
				message: '前回実行時に完了しなかった処理を中断として記録しました',
				result: 'INTERRUPTED',
				errorCode: 'PROCESS_INTERRUPTED',
				trace: { traceId: record.traceId, spanId: generateId(), parentSpanId: null },
				operationId: record.id,
				accountId: record.accountId,
				resourceIds: record.resourceIds,
				operation: record.operation,
				context: {
					previousStatus: previous.status,
					startedAt: previous.startedAt,
					lastUpdatedAt: previous.lastUpdatedAt,
				},
			});
		}

		await span.end({
			level: interrupted.length === 0 ? 'INFO' : 'WARN',
			result: 'SUCCESS',
			message: '前回実行時の未完了処理の確認を完了しました',
			context: { interruptedCount: interrupted.length },
		});
		return interrupted.map(({ record }) => record);
	};

	const track = async <T>(
		input: StartOperationInput,
		task: (record: OperationRecord) => Promise<OperationTaskResult<T>>,
	): Promise<T> => {
		const record = await start(input);
		let taskResult: OperationTaskResult<T>;
		try {
			taskResult = await task(record);
		} catch (error) {
			try {
				await complete(record.id, { status: 'FAILED', result: 'FAILURE' }, input.trace);
			} catch (recordError) {
				throw new AppError('OPERATION_RESULT_UNKNOWN', 'Failed to record operation failure', {
					cause: new AggregateError([error, recordError]),
				});
			}
			throw error;
		}
		await complete(record.id, taskResult.outcome, input.trace);
		return taskResult.value;
	};

	return { start, updateStatus, complete, track, recoverInterrupted };
};
