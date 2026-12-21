import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNHANDLED_ERROR_EVENTS } from '@/src/logging/global-error-handler';
import { OPERATION_FLOW_EVENTS } from '@/src/operations/operation-orchestrator';
import { OPERATION_RECORD_EVENTS } from '@/src/operations/operation-record-manager';
import {
	FOLDER_SCREEN,
	PASSWORD,
	TAB_ID,
	fakeBrowser,
	isBlocked,
	resetBrowser,
	startPreparedServiceWorker,
	startServiceWorker,
	trashPayload,
	writeFailure,
	type ServiceWorker,
} from './service-worker-harness';

/**
 * 実行環境・操作の文脈の障害注入テスト（要件 18.4、AC-046・AC-047）。
 * Service Worker の停止、対象リソース・保護設定・タブの変更、未処理例外・未処理 Promise Rejection で
 * 削除を遮断し、ログを残すことを確認する。
 */

const workers: ServiceWorker[] = [];

beforeEach(() => {
	resetBrowser();
});

afterEach(() => {
	for (const worker of workers.splice(0)) worker.stop();
	vi.restoreAllMocks();
});

const prepare = async () => {
	const prepared = await startPreparedServiceWorker();
	workers.push(prepared.worker);
	return prepared;
};

/** 保護対象の削除を検知し、追加認証に成功して認証許可を受け取るまで進める */
const authorize = async (worker: ServiceWorker, accountId: string) => {
	const operation = worker.newOperation();
	const evaluated = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));
	expect(evaluated).toMatchObject({ ok: true, payload: { decision: 'REQUIRE_AUTH' } });
	const requestId = worker.lastAuthRequestId();
	await worker.orchestrator.loadAuthRequest(requestId);
	expect(await worker.orchestrator.submitPassword(requestId, PASSWORD)).toEqual({
		status: 'AUTHORIZED',
	});
	return { operation, requestId };
};

const flowLogs = async (worker: ServiceWorker, operationId: string) =>
	(await worker.persistedLogs()).filter((log) => log.operationId === operationId);

describe('障害注入: Service Worker の停止', () => {
	it('認証許可の発行後に停止した場合、許可は失われ、次回起動時に中断として記録する（AC-047）', async () => {
		const { worker, state, accountId } = await prepare();
		const { operation, requestId } = await authorize(worker, accountId);

		// Service Worker の停止（ブラウザの強制終了・アイドル停止）
		worker.stop();
		workers.splice(0);
		const restarted = startServiceWorker({ state });
		workers.push(restarted);
		await restarted.ready;

		expect(await restarted.operationRecords()).toEqual([
			expect.objectContaining({
				status: 'INTERRUPTED',
				result: 'INTERRUPTED',
				traceId: operation.trace.traceId,
			}),
		]);
		const logs = await restarted.persistedLogs();
		expect(logs.find((log) => log.event === OPERATION_RECORD_EVENTS.interrupted)).toMatchObject({
			level: 'WARN',
			errorCode: 'PROCESS_INTERRUPTED',
			traceId: operation.trace.traceId,
			context: expect.objectContaining({ previousStatus: 'AUTHORIZED' }),
		});

		// 停止前の認証許可で再実行しても許可しない
		const executed = await restarted.send('OPERATION_EXECUTE', operation, trashPayload(accountId));
		expect(isBlocked(executed)).toBe(true);
		expect(await restarted.orchestrator.submitPassword(requestId, PASSWORD)).toEqual({
			status: 'EXPIRED',
		});
		expect(
			(await restarted.persistedLogs()).find(
				(log) => log.event === OPERATION_FLOW_EVENTS.rejectedRequest,
			),
		).toMatchObject({ operationId: operation.operationId, errorCode: 'GRANT_MISMATCH' });
	});
});

describe('障害注入: 対象リソース・文脈の変更', () => {
	it('認証許可の発行後に対象リソースが変わった再実行は許可せず、拒否を記録する', async () => {
		const { worker, accountId } = await prepare();
		const { operation } = await authorize(worker, accountId);

		const executed = await worker.send(
			'OPERATION_EXECUTE',
			operation,
			trashPayload(accountId, FOLDER_SCREEN, 'resource-2'),
		);

		expect(executed).toMatchObject({
			ok: true,
			payload: { permitted: false, errorCode: 'GRANT_MISMATCH' },
		});
		const logs = await flowLogs(worker, operation.operationId);
		expect(logs.find((log) => log.event === 'grant.consume_rejected')).toMatchObject({
			errorCode: 'GRANT_MISMATCH',
		});
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			result: 'BLOCKED',
			errorCode: 'GRANT_MISMATCH',
			context: expect.objectContaining({ permitted: false, grantConsumeResult: 'FAILED' }),
		});
		expect(logs.some((log) => log.event === OPERATION_FLOW_EVENTS.permitted)).toBe(false);
	});

	it('認証中に保護設定が変更された場合は認証許可を発行せず、再検証の不一致を記録する', async () => {
		const { worker, accountId } = await prepare();
		const operation = worker.newOperation();
		await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));
		const requestId = worker.lastAuthRequestId();
		await worker.orchestrator.loadAuthRequest(requestId);

		await worker.settingsStore.incrementProtectionRevision();
		const submitted = await worker.orchestrator.submitPassword(requestId, PASSWORD);

		expect(submitted).toEqual({ status: 'EXPIRED' });
		const logs = await flowLogs(worker, operation.operationId);
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.revalidated)).toMatchObject({
			result: 'BLOCKED',
			errorCode: 'CONFIG_CHANGED',
		});
		expect(logs.some((log) => log.event === 'grant.issued')).toBe(false);
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'DENIED', result: 'BLOCKED' }),
		]);
	});

	it.each([
		[
			'保護設定の変更',
			'PROTECTION_SETTINGS_CHANGED',
			() => fakeBrowser.storage.local.set({ protectionRevision: 5 }),
		],
		[
			'タブを閉じた',
			'TAB_CLOSED',
			() => fakeBrowser.tabs.onRemoved.trigger(TAB_ID, { windowId: 1, isWindowClosing: false }),
		],
		[
			'ページ遷移',
			'PAGE_NAVIGATED',
			() =>
				fakeBrowser.tabs.onUpdated.trigger(
					TAB_ID,
					{ status: 'loading' },
					{
						id: TAB_ID,
						index: 0,
						active: true,
						highlighted: true,
						incognito: false,
						pinned: false,
						windowId: 1,
						discarded: false,
						autoDiscardable: true,
						groupId: -1,
						frozen: false,
						selected: true,
						lastAccessed: 0,
					},
				),
		],
	])(
		'認証許可の発行後に%sが起きた場合は許可を失効させ、再実行を許可しない',
		async (_label, reason, trigger) => {
			const { worker, accountId } = await prepare();
			const { operation } = await authorize(worker, accountId);

			await trigger();
			await vi.waitFor(async () => {
				expect(
					(await worker.persistedLogs()).find((log) => log.event === 'grant.revoked'),
				).toMatchObject({ context: expect.objectContaining({ revocationReason: reason }) });
			});
			const executed = await worker.send('OPERATION_EXECUTE', operation, trashPayload(accountId));

			expect(isBlocked(executed)).toBe(true);
			const logs = await flowLogs(worker, operation.operationId);
			expect(logs.some((log) => log.event === OPERATION_FLOW_EVENTS.permitted)).toBe(false);
			expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
				context: expect.objectContaining({ permitted: false }),
			});
		},
	);
});

describe('障害注入: 未処理例外・未処理 Promise Rejection', () => {
	/** Service Worker のグローバルに届く ErrorEvent・PromiseRejectionEvent を模したイベント */
	const globalEvent = (type: 'error' | 'unhandledrejection', field: string, value: unknown) => {
		const event = new Event(type);
		Object.defineProperty(event, field, { value });
		return event;
	};

	it.each([
		['未処理例外', 'error', 'error', UNHANDLED_ERROR_EVENTS.EXCEPTION],
		['未処理 Promise Rejection', 'unhandledrejection', 'reason', UNHANDLED_ERROR_EVENTS.REJECTION],
	] as const)('%sを捕捉してログに記録する（AC-046）', async (_label, type, field, event) => {
		const { worker } = await prepare();

		worker.globalScope.dispatchEvent(globalEvent(type, field, new TypeError('unexpected failure')));

		await vi.waitFor(async () => {
			expect((await worker.persistedLogs()).find((log) => log.event === event)).toMatchObject({
				level: 'ERROR',
				category: 'ERROR',
				result: 'FAILURE',
				errorCode: 'UNHANDLED_EXCEPTION',
				context: expect.objectContaining({ executionContext: 'service-worker' }),
			});
		});
	});

	it('未処理エラーをログに保存できない場合は開発者コンソールに出力する（AC-046）', async () => {
		const { worker } = await prepare();
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		worker.faults.set('logs', { write: { error: writeFailure } });

		worker.globalScope.dispatchEvent(
			globalEvent('unhandledrejection', 'reason', new Error('rejected')),
		);

		await vi.waitFor(() => {
			expect(consoleError).toHaveBeenCalledWith(
				expect.stringContaining('[LOG_PERSIST_FAILED]'),
				expect.anything(),
				expect.any(Error),
			);
		});
		expect(
			worker.sink
				.getEmergencyEntries()
				.find((entry) => entry.event === UNHANDLED_ERROR_EVENTS.REJECTION),
		).toBeDefined();
	});

	it('操作の処理中に例外が発生した場合は FAILED として記録し、削除を許可しない', async () => {
		const { worker, accountId } = await prepare();
		// 追加認証画面を開けない（ウィンドウの作成に失敗する）
		worker.openAuthPage.mockRejectedValueOnce(new Error('window could not be created'));
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		expect(await worker.orchestrator.submitPassword(worker.lastAuthRequestId(), PASSWORD)).toEqual({
			status: 'EXPIRED',
		});
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'FAILED', result: 'FAILURE' }),
		]);
		const logs = await flowLogs(worker, operation.operationId);
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			level: 'ERROR',
			result: 'FAILURE',
			context: expect.objectContaining({ finalStatus: 'FAILED', permitted: false }),
		});
	});
});
