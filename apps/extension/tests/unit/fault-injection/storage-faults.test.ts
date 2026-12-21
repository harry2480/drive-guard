import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OPERATION_FLOW_EVENTS } from '@/src/operations/operation-orchestrator';
import { OPERATION_RECORD_EVENTS } from '@/src/operations/operation-record-manager';
import { STORAGE_EVENTS } from '@/src/storage/storage-log';
import {
	createPersistentState,
	isBlocked,
	quotaExceeded,
	resetBrowser,
	startPreparedServiceWorker,
	startServiceWorker,
	trashPayload,
	writeFailure,
	type ServiceWorker,
} from './service-worker-harness';

/**
 * ストレージ障害の障害注入テスト（要件 18.4、AC-043）。
 * データ用 IndexedDB の容量不足・書き込み失敗・オープン失敗で削除を遮断し、ログを残すことを確認する。
 */

let worker: ServiceWorker | null = null;

beforeEach(() => {
	resetBrowser();
});

afterEach(() => {
	worker?.stop();
	worker = null;
});

const prepare = async () => {
	const prepared = await startPreparedServiceWorker();
	worker = prepared.worker;
	return prepared;
};

const MESSAGE_FAILED_EVENT = 'messaging.message_failed';

describe('障害注入: ストレージ', () => {
	it('容量不足で操作記録を保存できない場合は削除を遮断し、容量不足をログに残す', async () => {
		const { worker, accountId } = await prepare();
		worker.faults.set('operationRecords', { write: { error: quotaExceeded } });
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(isBlocked(response)).toBe(true);
		expect(response).toMatchObject({
			ok: false,
			error: { reason: 'HANDLER_FAILED', errorCode: 'STORAGE_QUOTA_EXCEEDED' },
		});
		expect(worker.openAuthPage).not.toHaveBeenCalled();
		const logs = await worker.persistedLogs();
		expect(logs.find((log) => log.event === STORAGE_EVENTS.quotaExceeded)).toMatchObject({
			level: 'ERROR',
			result: 'FAILURE',
			errorCode: 'STORAGE_QUOTA_EXCEEDED',
		});
		expect(logs.find((log) => log.event === MESSAGE_FAILED_EVENT)).toMatchObject({
			operationId: operation.operationId,
			traceId: operation.trace.traceId,
			errorCode: 'STORAGE_QUOTA_EXCEEDED',
		});
		expect(await worker.operationRecords()).toEqual([]);
	});

	it('処理の途中で IndexedDB への書き込みが失敗した場合は FAILED として記録し、削除を許可しない', async () => {
		const { worker, accountId } = await prepare();
		// 操作記録の作成は成功し、次の状態更新（BLOCKED_PENDING）だけが失敗する
		worker.faults.set('operationRecords', {
			write: { error: writeFailure, skip: 1, remaining: 1 },
		});
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		expect(worker.openAuthPage).not.toHaveBeenCalled();
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'FAILED', result: 'FAILURE' }),
		]);
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === STORAGE_EVENTS.transaction && log.result === 'FAILURE'),
		).toMatchObject({ level: 'ERROR', errorCode: 'STORAGE_WRITE_FAILED' });
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			operationId: operation.operationId,
			result: 'FAILURE',
			errorCode: 'STORAGE_WRITE_FAILED',
			context: expect.objectContaining({ finalStatus: 'FAILED', permitted: false }),
		});
	});

	it('書き込みが続けて失敗し結果も記録できない場合は失敗応答を返し、未完了の記録を残す', async () => {
		const { worker, state, accountId } = await prepare();
		worker.faults.set('operationRecords', { write: { error: writeFailure, skip: 1 } });
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(isBlocked(response)).toBe(true);
		expect(response).toMatchObject({ ok: false, error: { errorCode: 'STORAGE_WRITE_FAILED' } });
		const logs = await worker.persistedLogs();
		expect(logs.find((log) => log.event === MESSAGE_FAILED_EVENT)).toMatchObject({
			operationId: operation.operationId,
		});
		// 終了状態を記録できなかった操作は、次回起動時に中断として検知される（AC-047）
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'DETECTED' }),
		]);
		worker.stop();
		const restarted = startServiceWorker({ state });
		await restarted.ready;
		expect(await restarted.operationRecords()).toEqual([
			expect.objectContaining({ status: 'INTERRUPTED', traceId: operation.trace.traceId }),
		]);
		restarted.stop();
	});

	it('起動時の準備（データベースの読み書き）に失敗した場合は操作を受け付けず、失敗をログに残す', async () => {
		const state = createPersistentState();
		// 別のバージョンで作成済みの、想定したテーブルを持たないデータベース（ダウングレード・破損等）
		await new Promise<void>((resolve, reject) => {
			const request = state.dataIndexedDB.open('drive-guard-data-fault', 1_000);
			request.onsuccess = () => {
				request.result.close();
				resolve();
			};
			request.onerror = () => reject(request.error);
		});
		worker = startServiceWorker({ state });
		await worker.settingsStore.initialize();
		await expect(worker.ready).rejects.toThrow();
		const operation = worker.newOperation();

		const response = await worker.send(
			'OPERATION_EVALUATE',
			operation,
			trashPayload('00000000-0000-4000-8000-000000000001'),
		);

		expect(isBlocked(response)).toBe(true);
		expect(response).toMatchObject({ ok: false, error: { reason: 'HANDLER_FAILED' } });
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === STORAGE_EVENTS.transaction && log.result === 'FAILURE'),
		).toMatchObject({ level: 'ERROR', errorCode: 'STORAGE_WRITE_FAILED' });
		expect(
			logs.find(
				(log) => log.event === OPERATION_RECORD_EVENTS.recovery && log.result === 'FAILURE',
			),
		).toMatchObject({ level: 'ERROR' });
		expect(logs.find((log) => log.event === MESSAGE_FAILED_EVENT)).toMatchObject({
			operationId: operation.operationId,
		});
		expect(worker.errors.length).toBeGreaterThan(0);
	});
});
