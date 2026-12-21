import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIERARCHY_RESOLUTION_EVENTS } from '@/src/operations/hierarchy-resolution-service';
import { OPERATION_FLOW_EVENTS } from '@/src/operations/operation-orchestrator';
import { STORAGE_EVENTS } from '@/src/storage/storage-log';
import { protectedResource } from '../helpers/storage-test-setup';
import {
	FOLDER_SCREEN,
	fakeBrowser,
	PROTECTED_FOLDER_ID,
	UNPROTECTED_SCREEN,
	isBlocked,
	readFailure,
	resetBrowser,
	startPreparedServiceWorker,
	trashPayload,
	uuid,
	type ServiceWorker,
} from './service-worker-harness';

/**
 * 保護判定の障害注入テスト（要件 18.4、AC-039・AC-040・AC-043・AC-049）。
 * 祖先情報の欠落・不整合、保護判定タイムアウト、保護対象の読み込み失敗で削除を遮断し、ログを残すことを確認する。
 */

let worker: ServiceWorker | null = null;

beforeEach(() => {
	resetBrowser();
});

afterEach(() => {
	worker?.stop();
	worker = null;
	vi.restoreAllMocks();
});

const prepare = async (options: Parameters<typeof startPreparedServiceWorker>[0] = {}) => {
	const prepared = await startPreparedServiceWorker(options);
	worker = prepared.worker;
	return prepared;
};

describe('障害注入: 保護判定', () => {
	it('障害がなければ保護対象の削除は追加認証を要求する（比較の基準）', async () => {
		const { worker, accountId } = await prepare();

		const response = await worker.send(
			'OPERATION_EVALUATE',
			worker.newOperation(),
			trashPayload(accountId),
		);

		expect(response).toMatchObject({
			ok: true,
			payload: { status: 'INHERITED', decision: 'REQUIRE_AUTH' },
		});
		expect(isBlocked(response)).toBe(false);
	});

	it('所属フォルダを読み取れない画面（検索結果）からの削除は追加認証を要求し、理由をログに残す（AC-039）', async () => {
		const { worker, accountId } = await prepare();
		const operation = worker.newOperation();

		const response = await worker.send(
			'OPERATION_EVALUATE',
			operation,
			trashPayload(accountId, {
				viewType: 'SEARCH',
				currentFolderId: null,
				breadcrumbIds: [],
				breadcrumbComplete: false,
			}),
		);

		// 保護状態は確定できないため UNKNOWN のまま、拒否ではなく認証を要求する（要件 10.4）
		expect(response).toMatchObject({
			ok: true,
			payload: { status: 'UNKNOWN', decision: 'REQUIRE_AUTH' },
		});
		expect(isBlocked(response)).toBe(false);
		const logs = await worker.persistedLogs();
		const protection = logs.find(
			(log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion,
		);
		expect(protection).toMatchObject({
			result: 'SUCCESS',
			context: expect.objectContaining({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
				hierarchyUnresolvedReasons: ['VIEW_WITHOUT_FOLDER'],
			}),
		});
		const decided = logs.find((log) => log.event === OPERATION_FLOW_EVENTS.decided);
		expect(decided).toMatchObject({
			context: expect.objectContaining({
				decision: 'REQUIRE_AUTH',
				protectionStatus: 'UNKNOWN',
				reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
			}),
		});
	});

	it('画面種別を認識できない画面からの削除は判定不能として遮断し、ログに残す（AC-039）', async () => {
		const { worker, accountId } = await prepare();
		const operation = worker.newOperation();

		const response = await worker.send(
			'OPERATION_EVALUATE',
			operation,
			trashPayload(accountId, {
				viewType: 'OTHER',
				currentFolderId: null,
				breadcrumbIds: [],
				breadcrumbComplete: false,
			}),
		);

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		const logs = await worker.persistedLogs();
		const protection = logs.find(
			(log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion,
		);
		expect(protection).toMatchObject({
			result: 'BLOCKED',
			errorCode: 'PROTECTION_UNKNOWN',
			context: expect.objectContaining({ hierarchyUnresolvedReasons: ['VIEW_UNRECOGNIZED'] }),
		});
		const completed = logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed);
		expect(completed).toMatchObject({
			operationId: operation.operationId,
			traceId: operation.trace.traceId,
			result: 'BLOCKED',
			errorCode: 'PROTECTION_UNKNOWN',
		});
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'DENIED', result: 'BLOCKED' }),
		]);
	});

	it('パンくずが重複・循環している（観測が不整合な）画面からの削除を遮断する（AC-039）', async () => {
		const { worker, accountId } = await prepare();

		const response = await worker.send(
			'OPERATION_EVALUATE',
			worker.newOperation(),
			trashPayload(accountId, {
				viewType: 'FOLDER',
				currentFolderId: 'folder-2',
				breadcrumbIds: ['folder-2', 'root'],
				breadcrumbComplete: true,
			}),
		);

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion),
		).toMatchObject({
			result: 'BLOCKED',
			context: expect.objectContaining({
				hierarchyUnresolvedReasons: ['OBSERVATION_INCONSISTENT'],
			}),
		});
	});

	it('フォルダ画面で表示中フォルダを取得できない（祖先情報が欠落した）場合は遮断する（AC-039）', async () => {
		const { worker, accountId } = await prepare();

		const response = await worker.send(
			'OPERATION_EVALUATE',
			worker.newOperation(),
			trashPayload(accountId, {
				viewType: 'FOLDER',
				currentFolderId: null,
				breadcrumbIds: [],
				breadcrumbComplete: false,
			}),
		);

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion),
		).toMatchObject({
			result: 'BLOCKED',
			context: expect.objectContaining({ hierarchyUnresolvedReasons: ['CURRENT_FOLDER_UNKNOWN'] }),
		});
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			result: 'BLOCKED',
		});
	});

	it('祖先チェーンが不完全な保護対象でも、記録できた範囲の祖先の削除は追加認証なしに許可しない', async () => {
		const { worker, accountId } = await prepare();
		// 祖先チェーンを途中までしか記録できていない保護対象（AC-041 の状態）
		await worker.store.put(
			'protectedResources',
			protectedResource({
				id: uuid(1002),
				accountId,
				resourceId: 'folder-3',
				ancestorIds: ['folder-4'],
				ancestorsComplete: false,
			}),
		);

		// 記録できた範囲の祖先 folder-4 を、非保護の画面から削除する（間接削除）
		const response = await worker.send('OPERATION_EVALUATE', worker.newOperation(), {
			...trashPayload(accountId, UNPROTECTED_SCREEN),
			targets: [{ resourceId: 'folder-4', resourceType: 'folder', name: '親フォルダ' }],
		});

		expect(response).toMatchObject({
			ok: true,
			payload: { status: 'DIRECT', decision: 'REQUIRE_AUTH' },
		});
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion),
		).toMatchObject({
			result: 'SUCCESS',
			context: expect.objectContaining({ indirectlyAffectedRuleIds: [uuid(1002)] }),
		});
	});

	it('記録済み祖先チェーンが不整合（重複）な保護対象がある場合、影響範囲を確定できず遮断する', async () => {
		const { worker, accountId } = await prepare();
		await worker.store.put(
			'protectedResources',
			protectedResource({
				id: uuid(1003),
				accountId,
				resourceId: 'folder-3',
				ancestorIds: ['folder-9', 'folder-9', 'root'],
				ancestorsComplete: true,
			}),
		);

		const response = await worker.send('OPERATION_EVALUATE', worker.newOperation(), {
			...trashPayload(accountId, UNPROTECTED_SCREEN),
			targets: [{ resourceId: 'folder-9', resourceType: 'folder', name: '親フォルダ' }],
		});

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion),
		).toMatchObject({
			result: 'BLOCKED',
			context: expect.objectContaining({ indirectResults: ['UNDETERMINED'] }),
		});
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			result: 'BLOCKED',
		});
	});

	it('記録済み祖先との相違を検知し、再確認が必要なことをログに残す（AC-049）', async () => {
		const { worker, accountId } = await prepare();

		// 保護フォルダ folder-1 は ['root'] 直下として記録されているが、別のフォルダの下に表示された
		const result = await worker.hierarchy.checkAncestorRecords({
			accountId,
			screen: {
				viewType: 'FOLDER',
				currentFolderId: PROTECTED_FOLDER_ID,
				breadcrumbIds: ['folder-8', 'root'],
				breadcrumbComplete: true,
			},
			listedResourceIds: [],
		});

		expect(result).toMatchObject({
			status: 'CHECKED',
			discrepancies: [expect.objectContaining({ resourceId: PROTECTED_FOLDER_ID })],
		});
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.checkAncestorRecords),
		).toMatchObject({
			level: 'WARN',
			resourceIds: [PROTECTED_FOLDER_ID],
		});
	});

	it('保護判定がタイムアウトした場合は遮断し、タイムアウトをログに残す（AC-040）', async () => {
		const { worker, accountId } = await prepare({ evaluationTimeoutMs: 20 });
		let release = () => {};
		// 保護対象の読み込みが返ってこない（IndexedDB の応答遅延）
		worker.faults.set('protectedResources', {
			stall: { released: new Promise<void>((resolve) => (release = resolve)) },
		});
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(response).toMatchObject({ ok: true, payload: { status: 'UNKNOWN', decision: 'DENY' } });
		release();
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion),
		).toMatchObject({ result: 'TIMEOUT', errorCode: 'PROTECTION_UNKNOWN' });
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			operationId: operation.operationId,
			result: 'TIMEOUT',
			errorCode: 'PROTECTION_UNKNOWN',
		});
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'DENIED', result: 'TIMEOUT' }),
		]);
		expect(worker.openAuthPage).not.toHaveBeenCalled();
	});

	it('保護対象を読み込めない場合は遮断し、読み込み失敗をログに残す（AC-043）', async () => {
		const { worker, accountId } = await prepare();
		worker.faults.set('protectedResources', { read: { error: readFailure } });
		const operation = worker.newOperation();

		const response = await worker.send('OPERATION_EVALUATE', operation, trashPayload(accountId));

		expect(isBlocked(response)).toBe(true);
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === STORAGE_EVENTS.dataRead && log.result === 'FAILURE'),
		).toMatchObject({ errorCode: 'STORAGE_READ_FAILED' });
		expect(
			logs.find((log) => log.event === HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion),
		).toMatchObject({ result: 'FAILURE', errorCode: 'STORAGE_READ_FAILED' });
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			operationId: operation.operationId,
			result: 'FAILURE',
		});
		expect(await worker.operationRecords()).toEqual([
			expect.objectContaining({ status: 'FAILED', result: 'FAILURE' }),
		]);
	});

	it('保護設定（chrome.storage.local）を読み込めない場合は遮断する（AC-043）', async () => {
		const { worker, accountId } = await prepare();
		vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValue(new Error('storage unavailable'));

		const response = await worker.send(
			'OPERATION_EVALUATE',
			worker.newOperation(),
			trashPayload(accountId, FOLDER_SCREEN),
		);

		expect(isBlocked(response)).toBe(true);
		const logs = await worker.persistedLogs();
		expect(
			logs.find((log) => log.event === STORAGE_EVENTS.settingsRead && log.result === 'FAILURE'),
		).toMatchObject({ errorCode: 'STORAGE_READ_FAILED' });
		expect(logs.find((log) => log.event === OPERATION_FLOW_EVENTS.completed)).toMatchObject({
			result: 'FAILURE',
		});
	});
});
