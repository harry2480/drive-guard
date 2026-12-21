import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OPERATION_FLOW_EVENTS } from '@/src/operations/operation-orchestrator';
import {
	PASSWORD,
	isBlocked,
	quotaExceeded,
	resetBrowser,
	startPreparedServiceWorker,
	trashPayload,
	writeFailure,
	type ServiceWorker,
} from './service-worker-harness';

/**
 * ログ保存失敗の障害注入テスト（要件 18.4、FR-044、AC-044・AC-045）。
 * ログの IndexedDB への書き込みを失敗させ、再保存・警告・削除の拒否を確認する。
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

describe('障害注入: ログ保存失敗', () => {
	it('一時的に保存できなかったログを再保存し、通常どおり判定する（AC-044）', async () => {
		const { worker, accountId } = await prepare();
		// 最初の書き込みと1回目の再保存が失敗し、2回目の再保存で成功する
		worker.faults.set('logs', { write: { error: writeFailure, remaining: 2 } });
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(response).toMatchObject({ ok: true, payload: { decision: 'REQUIRE_AUTH' } });
		expect(worker.sink.getStatus()).toMatchObject({ health: 'HEALTHY', bufferedCount: 0 });
		expect(worker.persistenceEvents).toEqual([]);
		const logs = await worker.persistedLogs();
		expect(
			logs.filter((log) => log.operationId === operation.operationId).map((log) => log.event),
		).toEqual(
			expect.arrayContaining([
				OPERATION_FLOW_EVENTS.detected,
				OPERATION_FLOW_EVENTS.decided,
				OPERATION_FLOW_EVENTS.authRequested,
			]),
		);
	});

	it.each([
		['書き込み失敗', writeFailure],
		['容量不足', quotaExceeded],
	])(
		'ログを保存できない状態（%s）では削除を遮断し、警告を出してログを緊急バッファに保持する（AC-044）',
		async (_label, error) => {
			const { worker, accountId } = await prepare();
			worker.faults.set('logs', { write: { error } });
			const operation = worker.newOperation();

			const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

			expect(isBlocked(response)).toBe(true);
			expect(response).toMatchObject({ ok: false, error: { errorCode: 'LOG_PERSIST_FAILED' } });
			expect(worker.openAuthPage).not.toHaveBeenCalled();
			// 拡張機能状態を DEGRADED にする警告（要件 13.3）
			expect(worker.persistenceEvents).toEqual([
				expect.objectContaining({
					type: 'LOG_PERSISTENCE_FAILED',
					extensionState: 'DEGRADED',
					errorCode: 'LOG_PERSIST_FAILED',
					reason: 'RETRY_EXHAUSTED',
				}),
			]);
			expect(worker.sink.getStatus().health).toBe('DEGRADED');
			// 永続化できなかったログは緊急バッファに残る
			expect(worker.sink.getEmergencyEntries().length).toBeGreaterThan(0);
			const persisted = await worker.persistedLogs();
			expect(persisted.some((log) => log.operationId === operation.operationId)).toBe(false);
		},
	);

	it('保存先が復旧したら緊急バッファのログを再保存し、警告を解除する（AC-044）', async () => {
		const { worker, accountId } = await prepare();
		worker.faults.set('logs', { write: { error: writeFailure } });
		const failed = await worker.send(
			'OPERATION_EVALUATE',
			worker.newOperation(),
			trashPayload(accountId),
		);
		expect(isBlocked(failed)).toBe(true);
		const buffered = worker.sink.getEmergencyEntries().map((entry) => entry.id);
		expect(buffered.length).toBeGreaterThan(0);

		worker.faults.delete('logs');
		const response = await worker.send(
			'OPERATION_EVALUATE',
			worker.newOperation(),
			trashPayload(accountId),
		);

		expect(response).toMatchObject({ ok: true, payload: { decision: 'REQUIRE_AUTH' } });
		expect(worker.sink.getStatus()).toMatchObject({ health: 'HEALTHY', bufferedCount: 0 });
		expect(worker.persistenceEvents.map((event) => event.type)).toEqual([
			'LOG_PERSISTENCE_FAILED',
			'LOG_PERSISTENCE_RECOVERED',
		]);
		const persistedIds = new Set((await worker.persistedLogs()).map((log) => log.id));
		expect(buffered.filter((id) => !persistedIds.has(id))).toEqual([]);
	});

	it('認証結果のログを保存できない場合は認証許可を発行せず、削除を拒否する（AC-045）', async () => {
		const { worker, accountId } = await prepare();
		const operation = worker.newOperation();
		const evaluated = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));
		expect(evaluated).toMatchObject({ ok: true, payload: { decision: 'REQUIRE_AUTH' } });
		const requestId = worker.lastAuthRequestId();
		await worker.orchestrator.loadAuthRequest(requestId);

		// 認証画面でパスワードを送信する直前から、ログを保存できなくなる
		worker.faults.set('logs', { write: { error: writeFailure } });
		const submitted = await worker.orchestrator.submitPassword(requestId, PASSWORD);

		expect(submitted).toEqual({ status: 'ERROR', errorCode: 'LOG_PERSIST_FAILED' });
		// 認証結果のログは緊急バッファに保持され、保存先の復旧後に永続化される
		expect(
			worker.sink
				.getEmergencyEntries()
				.find((entry) => entry.event === OPERATION_FLOW_EVENTS.authResult),
		).toMatchObject({ operationId: operation.operationId, result: 'SUCCESS' });

		worker.faults.delete('logs');
		const executed = await worker.send('OPERATION_EXECUTE', operation, trashPayload(accountId));

		expect(executed).toMatchObject({
			ok: true,
			payload: { permitted: false, errorCode: 'GRANT_MISMATCH' },
		});
		const logs = await worker.persistedLogs();
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.authResult)).toMatchObject({
			operationId: operation.operationId,
		});
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.rejectedRequest)).toMatchObject({
			operationId: operation.operationId,
			errorCode: 'GRANT_MISMATCH',
		});
		expect(logs.some((log) => log.event === OPERATION_FLOW_EVENTS.permitted)).toBe(false);
	});
});
