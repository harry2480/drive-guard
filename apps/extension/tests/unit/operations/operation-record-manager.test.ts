import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	createOperationRecordManager,
	isTerminalOperationStatus,
	OPERATION_RECORD_EVENTS,
	TERMINAL_OPERATION_STATUSES,
} from '@/src/operations/operation-record-manager';
import { OPERATION_STATUSES } from '@/src/schemas/enums';
import type { OperationRecord } from '@/src/schemas/operation-record';
import { createDataStore, type DataStore } from '@/src/storage/data-store';
import { createTestDatabase, createTestStorageLog, uuid } from '../helpers/storage-test-setup';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const TRACE: TraceContext = { traceId: uuid(901), spanId: uuid(902), parentSpanId: null };

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

/** 時刻・UUID を固定した OperationRecordManager と、操作ログの保存先を作る */
const setup = (options: { store?: (store: DataStore) => DataStore } = {}) => {
	const db = createTestDatabase();
	opened.push(db);
	const { storageLog } = createTestStorageLog();
	const baseStore = createDataStore({ db, storageLog });
	const store = options.store?.(baseStore) ?? baseStore;
	let time = T0;
	let idCount = 0;
	const sink = new InMemoryLogSink();
	const generateId = () => uuid(++idCount);
	const logger = createLogger({
		module: 'operations',
		sink,
		extensionVersion: '0.0.0',
		now: () => time,
		generateId: () => uuid(5000 + ++idCount),
	});
	const manager = createOperationRecordManager({ store, logger, now: () => time, generateId });
	const advance = (ms: number) => {
		time += ms;
	};
	return { manager, store: baseStore, sink, advance };
};

const startInput = {
	operation: 'TRASH',
	accountId: 'account-1',
	resourceIds: ['resource-1'],
	trace: TRACE,
} as const;

const record = (overrides: Partial<OperationRecord> = {}): OperationRecord => ({
	id: uuid(701),
	traceId: uuid(801),
	accountId: 'account-1',
	operation: 'PERMANENT_DELETE',
	resourceIds: ['resource-9'],
	status: 'AUTHENTICATING',
	startedAt: '2025-12-31T23:00:00.000Z',
	completedAt: null,
	lastUpdatedAt: '2025-12-31T23:00:05.000Z',
	result: 'STARTED',
	...overrides,
});

describe('createOperationRecordManager', () => {
	it('終了状態は要件 7.4 の終了状態だけで、それ以外は処理中として扱う', () => {
		const active = OPERATION_STATUSES.filter((status) => !isTerminalOperationStatus(status));
		expect(active).toEqual([
			'DETECTED',
			'BLOCKED_PENDING',
			'RESOLVING',
			'EVALUATING',
			'AUTH_REQUIRED',
			'AUTHENTICATING',
			'AUTHORIZED',
			'EXECUTING',
			'VERIFYING',
		]);
		expect(TERMINAL_OPERATION_STATUSES).toHaveLength(OPERATION_STATUSES.length - active.length);
	});

	describe('開始と終了', () => {
		it('開始時に未完了の操作記録を保存する', async () => {
			const { manager, store } = setup();
			const started = await manager.start(startInput);

			expect(started).toEqual({
				id: uuid(1),
				traceId: TRACE.traceId,
				accountId: 'account-1',
				operation: 'TRASH',
				resourceIds: ['resource-1'],
				status: 'DETECTED',
				startedAt: '2026-01-01T00:00:00.000Z',
				completedAt: null,
				lastUpdatedAt: '2026-01-01T00:00:00.000Z',
				result: 'STARTED',
			});
			expect(await store.get('operationRecords', started.id)).toEqual(started);
		});

		it('処理中の状態を更新し、終了時に終了状態・結果・終了日時を記録する', async () => {
			const { manager, store, advance } = setup();
			const started = await manager.start(startInput);
			advance(1000);
			const evaluating = await manager.updateStatus(started.id, 'EVALUATING');
			expect(evaluating).toMatchObject({
				status: 'EVALUATING',
				lastUpdatedAt: '2026-01-01T00:00:01.000Z',
				completedAt: null,
			});

			advance(1000);
			const completed = await manager.complete(started.id, {
				status: 'DENIED',
				result: 'BLOCKED',
			});
			expect(completed).toMatchObject({
				status: 'DENIED',
				result: 'BLOCKED',
				completedAt: '2026-01-01T00:00:02.000Z',
				lastUpdatedAt: '2026-01-01T00:00:02.000Z',
			});
			expect(await store.get('operationRecords', started.id)).toEqual(completed);
		});

		it('終了済みの記録は更新できない', async () => {
			const { manager } = setup();
			const started = await manager.start(startInput);
			await manager.complete(started.id, { status: 'COMPLETED', result: 'SUCCESS' });

			await expect(manager.updateStatus(started.id, 'EXECUTING')).rejects.toMatchObject({
				code: 'OPERATION_RESULT_UNKNOWN',
			});
			await expect(
				manager.complete(started.id, { status: 'FAILED', result: 'FAILURE' }),
			).rejects.toBeInstanceOf(AppError);
		});

		it('存在しない記録は更新できない', async () => {
			const { manager } = setup();
			await expect(
				manager.complete(uuid(999), { status: 'COMPLETED', result: 'SUCCESS' }),
			).rejects.toMatchObject({ code: 'OPERATION_RESULT_UNKNOWN' });
		});
	});

	describe('track', () => {
		it('処理の結果で記録を終了し、処理の値を返す', async () => {
			const { manager, store } = setup();
			const value = await manager.track(startInput, async (started) => {
				expect(await store.get('operationRecords', started.id)).toMatchObject({
					completedAt: null,
				});
				return { outcome: { status: 'UNKNOWN', result: 'UNKNOWN' }, value: 'done' };
			});

			expect(value).toBe('done');
			expect(await store.getAll('operationRecords')).toEqual([
				expect.objectContaining({ status: 'UNKNOWN', result: 'UNKNOWN' }),
			]);
		});

		it('処理が失敗した場合は FAILED・FAILURE を記録し、同じエラーで reject する', async () => {
			const { manager, store } = setup();
			const failure = new AppError('TARGET_CHANGED', 'target changed');

			await expect(manager.track(startInput, () => Promise.reject(failure))).rejects.toBe(failure);
			expect(await store.getAll('operationRecords')).toEqual([
				expect.objectContaining({
					status: 'FAILED',
					result: 'FAILURE',
					completedAt: '2026-01-01T00:00:00.000Z',
				}),
			]);
		});

		it('失敗の記録もできない場合は、両方のエラーを含めて reject する', async () => {
			const failure = new Error('task failed');
			const { manager } = setup({
				store: (store) => ({
					...store,
					transaction: () => Promise.reject(new AppError('STORAGE_WRITE_FAILED', 'down')),
				}),
			});

			const rejected = await manager
				.track(startInput, () => Promise.reject(failure))
				.catch((error: unknown) => error);
			expect(rejected).toMatchObject({ code: 'OPERATION_RESULT_UNKNOWN' });
			const cause = (rejected as AppError).cause as AggregateError;
			expect(cause.errors[0]).toBe(failure);
			expect(cause.errors[1]).toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
		});
	});

	describe('起動時の中断検知（AC-047）', () => {
		it('未完了の記録を INTERRUPTED に更新し、PROCESS_INTERRUPTED としてログに記録する', async () => {
			const { manager, store, sink } = setup();
			const pending = record();
			const finished = record({
				id: uuid(702),
				status: 'COMPLETED',
				result: 'SUCCESS',
				completedAt: '2025-12-31T23:00:06.000Z',
			});
			await store.put('operationRecords', pending);
			await store.put('operationRecords', finished);

			const interrupted = await manager.recoverInterrupted();

			const expected: OperationRecord = {
				...pending,
				status: 'INTERRUPTED',
				result: 'INTERRUPTED',
				completedAt: '2026-01-01T00:00:00.000Z',
				lastUpdatedAt: '2026-01-01T00:00:00.000Z',
			};
			expect(interrupted).toEqual([expected]);
			expect(await store.get('operationRecords', pending.id)).toEqual(expected);
			expect(await store.get('operationRecords', finished.id)).toEqual(finished);

			const logs = sink.entries.filter(
				(entry) => entry.event === OPERATION_RECORD_EVENTS.interrupted,
			);
			expect(logs).toHaveLength(1);
			expect(logs[0]).toMatchObject({
				level: 'WARN',
				category: 'RECOVERY',
				result: 'INTERRUPTED',
				errorCode: 'PROCESS_INTERRUPTED',
				operationId: pending.id,
				traceId: pending.traceId,
				accountId: 'account-1',
				operation: 'PERMANENT_DELETE',
				resourceIds: ['resource-9'],
				context: {
					previousStatus: 'AUTHENTICATING',
					startedAt: pending.startedAt,
					lastUpdatedAt: pending.lastUpdatedAt,
				},
			});
		});

		it('すべての処理中の状態を検出し、確認の開始と件数をログに記録する', async () => {
			const { manager, store, sink } = setup();
			const active = OPERATION_STATUSES.filter((status) => !isTerminalOperationStatus(status));
			await Promise.all(
				active.map((status, index) =>
					store.put('operationRecords', record({ id: uuid(600 + index), status })),
				),
			);

			const interrupted = await manager.recoverInterrupted(TRACE);

			expect(interrupted).toHaveLength(active.length);
			expect(
				(await store.getAll('operationRecords')).every((item) => item.status === 'INTERRUPTED'),
			).toBe(true);
			const summary = sink.entries.filter(
				(entry) => entry.event === OPERATION_RECORD_EVENTS.recovery,
			);
			expect(summary.map((entry) => entry.result)).toEqual(['STARTED', 'SUCCESS']);
			expect(summary[0]?.traceId).toBe(TRACE.traceId);
			expect(summary[1]).toMatchObject({
				level: 'WARN',
				context: { interruptedCount: active.length },
			});
		});

		it('2回目の起動では同じ記録を再び中断として記録しない', async () => {
			const { manager, store, sink } = setup();
			await store.put('operationRecords', record());
			await manager.recoverInterrupted();

			expect(await manager.recoverInterrupted()).toEqual([]);
			expect(
				sink.entries.filter((entry) => entry.event === OPERATION_RECORD_EVENTS.interrupted),
			).toHaveLength(1);
		});

		it('未完了の記録がない場合は件数 0 を記録する', async () => {
			const { manager, sink } = setup();
			expect(await manager.recoverInterrupted()).toEqual([]);
			expect(sink.entries.at(-1)).toMatchObject({
				event: OPERATION_RECORD_EVENTS.recovery,
				level: 'INFO',
				result: 'SUCCESS',
				context: { interruptedCount: 0 },
			});
		});

		it('ストレージの失敗時は失敗をログに記録して reject する', async () => {
			const { manager, sink } = setup({
				store: (store) => ({
					...store,
					transaction: () => Promise.reject(new AppError('STORAGE_READ_FAILED', 'down')),
				}),
			});

			await expect(manager.recoverInterrupted()).rejects.toMatchObject({
				code: 'STORAGE_READ_FAILED',
			});
			expect(sink.entries.at(-1)).toMatchObject({
				event: OPERATION_RECORD_EVENTS.recovery,
				level: 'ERROR',
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});
	});
});
