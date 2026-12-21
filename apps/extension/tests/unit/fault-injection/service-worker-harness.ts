import 'fake-indexeddb/auto';
import type { DBCore, DBCoreTable, Dexie, Middleware } from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createAccountManager } from '@/src/accounts/account-manager';
import type { RateLimitedPasswordVerifyResult } from '@/src/auth/rate-limited-password-verifier';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import { startGrantRevocationTriggers } from '@/src/authorization/grant-revocation-triggers';
import {
	type GlobalErrorEventTarget,
	installLoggerErrorCapture,
} from '@/src/logging/global-error-handler';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import { createLogger } from '@/src/logging/logger';
import { type LogPersistenceEvent, ResilientLogSink } from '@/src/logging/resilient-log-sink';
import { startLogRotation } from '@/src/logging/start-log-rotation';
import { createErrorReportHandler } from '@/src/messaging/error-report';
import {
	MESSAGE_CHANNEL,
	MESSAGE_PROTOCOL_VERSION,
	type MessageResponse,
	type MessageType,
	type RequestMessage,
	type RequestPayload,
	type ScreenContext,
} from '@/src/messaging/message-contract';
import { createMessageReceiver } from '@/src/messaging/message-receiver';
import { listenForMessages, type RuntimeListenPort } from '@/src/messaging/runtime-messaging';
import { CONTENT_SCRIPT_ORIGINS } from '@/src/messaging/verify-sender';
import { createHierarchyResolutionService } from '@/src/operations/hierarchy-resolution-service';
import { createAccountIdentifyHandler } from '@/src/accounts/account-message-handler';
import { createOperationMessageHandlers } from '@/src/operations/operation-message-handlers';
import { createOperationOrchestrator } from '@/src/operations/operation-orchestrator';
import { createOperationRecordManager } from '@/src/operations/operation-record-manager';
import {
	createOperationResultVerifier,
	createUnavailableResultObserver,
} from '@/src/operations/operation-result-verifier';
import type { LogEntry } from '@/src/schemas/log-entry';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { createChromeLocalStorage } from '@/src/storage/key-value-storage';
import { createProtectedResourceRepository } from '@/src/storage/protected-resource-repository';
import { createSettingsStore } from '@/src/storage/settings-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { protectedResource } from '../helpers/storage-test-setup';

/**
 * 障害注入テスト（要件 18.4、#70）用の Service Worker 組み立て。
 *
 * entrypoints/background.ts と同じ順序・同じ実装で、ログ（IndexedDB）・データ（IndexedDB）・
 * 設定（chrome.storage.local）・操作処理フロー・メッセージ受信を組み立てる。
 * 境界だけをフェイクにする。
 * - IndexedDB: fake-indexeddb。障害は Dexie の DBCore ミドルウェアで IndexedDB の要求単位に注入する
 * - chrome API: WXT の fakeBrowser
 * - 時刻・UUID: 固定値・連番
 * - パスワード照合: 認証モジュールは本テストの対象外のため、照合結果だけを返すフェイク
 * - 実行結果の確認手段: 本番と同じく「確認手段なし」（Drive Adapter 未実装）
 *
 * 実際の Google Drive・ブラウザ・ネットワークには依存しない。
 */

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
export const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
export const TAB_ID = 7;
export const DOCUMENT_ID = 'DOCUMENT-0001';
export const PROTECTED_FOLDER_ID = 'folder-1';
export const PASSWORD = 'test-password-not-secret';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** 容量不足（IndexedDB の QuotaExceededError） */
export const quotaExceeded = () =>
	new DOMException('The current transaction exceeded its quota limitations.', 'QuotaExceededError');

/** IndexedDB の書き込み失敗（容量以外の原因） */
export const writeFailure = () => new DOMException('The transaction was aborted.', 'AbortError');

/** IndexedDB の読み込み失敗 */
export const readFailure = () => new DOMException('The operation failed.', 'UnknownError');

/** テーブルごとに注入する障害 */
export type TableFault = {
	/**
	 * 書き込み（add・put・delete）を失敗させる。
	 * skip 回の書き込みは成功させてから失敗させ、remaining 回失敗したら解除する（省略時は無制限）
	 */
	write?: { readonly error: () => Error; skip?: number; remaining?: number };
	/** 読み込みを失敗させる */
	read?: { readonly error: () => Error };
	/** 読み込みの結果を release されるまで返さない（判定の遅延） */
	stall?: { readonly released: Promise<void> };
};

export type FaultPlan = Map<string, TableFault>;

/** IndexedDB の要求単位に障害を注入する DBCore ミドルウェア */
const faultInjection = (plan: FaultPlan): Middleware<DBCore> => ({
	stack: 'dbcore',
	name: 'fault-injection',
	create: (down) => ({
		...down,
		table: (name) => {
			const table = down.table(name);
			const readFault = <T>(run: () => Promise<T>): Promise<T> => {
				const fault = plan.get(name);
				if (fault?.read !== undefined) return Promise.reject(fault.read.error());
				if (fault?.stall !== undefined) {
					const { released } = fault.stall;
					return run().then(async (value) => {
						await released;
						return value;
					});
				}
				return run();
			};
			const wrapped: DBCoreTable = {
				...table,
				mutate: (req) => {
					const write = plan.get(name)?.write;
					if (write?.skip !== undefined && write.skip > 0) {
						write.skip -= 1;
						return table.mutate(req);
					}
					if (write !== undefined && (write.remaining === undefined || write.remaining > 0)) {
						if (write.remaining !== undefined) write.remaining -= 1;
						return Promise.reject(write.error());
					}
					return table.mutate(req);
				},
				get: (req) => readFault(() => table.get(req)),
				getMany: (req) => readFault(() => table.getMany(req)),
				query: (req) => readFault(() => table.query(req)),
				openCursor: (req) => readFault(() => table.openCursor(req)),
				count: (req) => readFault(() => table.count(req)),
			};
			return wrapped;
		},
	}),
});

/** Service Worker の永続領域（再起動しても残るもの） */
export type PersistentState = {
	readonly dataIndexedDB: IDBFactory;
	readonly logDatabaseName: string;
};

let databaseCount = 0;

export const createPersistentState = (): PersistentState => ({
	dataIndexedDB: new IDBFactory(),
	logDatabaseName: `drive-guard-logs-fault-${++databaseCount}`,
});

export type ServiceWorkerOptions = {
	readonly state: PersistentState;
	/** 保護判定のタイムアウト。本番は10秒 */
	readonly evaluationTimeoutMs?: number;
	readonly verifyPassword?: () => Promise<RateLimitedPasswordVerifyResult>;
};

/** 再実行の基準になる画面: 保護フォルダ folder-1 を開いてファイルを選択している */
export const FOLDER_SCREEN: ScreenContext = {
	viewType: 'FOLDER',
	currentFolderId: PROTECTED_FOLDER_ID,
	breadcrumbIds: ['root'],
	breadcrumbComplete: true,
};

/** 非保護のフォルダを開いている画面 */
export const UNPROTECTED_SCREEN: ScreenContext = {
	viewType: 'FOLDER',
	currentFolderId: 'folder-2',
	breadcrumbIds: ['root'],
	breadcrumbComplete: true,
};

export type ServiceWorker = Awaited<ReturnType<typeof startServiceWorker>>;

/**
 * Service Worker を起動する（background.ts と同じ組み立て）。
 * 起動時の準備（データベースを開き、前回の未完了処理を中断として記録する）の完了は ready で待てる。
 */
export const startServiceWorker = (options: ServiceWorkerOptions) => {
	const { state } = options;
	const time = { now: T0 };
	const now = () => time.now;
	let idCount = 0;
	// 再起動後も ID が重複しないよう、データベース名ごとの連番に起動回数を混ぜる
	const instance = ++databaseCount;
	const generateId = () => uuid(instance * 100_000 + ++idCount);
	const extensionVersion = '0.0.0';
	const faults: FaultPlan = new Map();
	const persistenceEvents: LogPersistenceEvent[] = [];
	const errors: unknown[] = [];
	const onError = (error: unknown) => {
		errors.push(error);
	};

	// ログ（IndexedDB）とローテーション
	const logDb: LogDatabase = createLogDatabase(state.logDatabaseName);
	logDb.use(faultInjection(faults));
	const rotation = startLogRotation({
		db: logDb,
		alarms: fakeBrowser.alarms,
		runtime: fakeBrowser.runtime,
		extensionVersion,
		now,
		generateId,
		onError,
	});
	const sink = new ResilientLogSink({
		primary: rotation.sink,
		now,
		onEvent: (event) => {
			persistenceEvents.push(event);
		},
	});
	const createModuleLogger = (module: string) =>
		createLogger({ module, sink, extensionVersion, now, generateId });
	const logger = createModuleLogger('background');

	// 未処理例外・未処理 Promise Rejection の捕捉（AC-046）
	const globalScope = new EventTarget();
	const uninstallCapture = installLoggerErrorCapture({
		target: globalScope as unknown as GlobalErrorEventTarget,
		logger,
		executionContext: 'service-worker',
	});

	// データ（IndexedDB）と設定（chrome.storage.local）
	const dataDb: Dexie = createDataDatabase({
		name: 'drive-guard-data-fault',
		indexedDB: state.dataIndexedDB,
		IDBKeyRange,
	});
	dataDb.use(faultInjection(faults));
	const storageLog = createStorageLog(createModuleLogger('storage'));
	const store = createDataStore({ db: dataDb, storageLog });
	const settingsStore = createSettingsStore({ storage: createChromeLocalStorage(), storageLog });
	const operationRecords = createOperationRecordManager({ store, logger, now, generateId });

	const accountManager = createAccountManager({
		dataStore: store,
		logger: createModuleLogger('accounts'),
		now,
		generateId,
	});
	const authorizationManager = createAuthorizationManager({
		logger: createModuleLogger('authorization'),
		now,
		generateId,
	});
	const stopTriggers = startGrantRevocationTriggers({
		authorizationManager,
		accountManager,
		// fakeBrowser は tabs.onReplaced を実装していないため、その1つだけテスト用のイベントで補う
		tabs: {
			onRemoved: fakeBrowser.tabs.onRemoved,
			onUpdated: fakeBrowser.tabs.onUpdated,
			onReplaced: { addListener: () => undefined, removeListener: () => undefined },
		},
		storage: fakeBrowser.storage,
		onError,
	});

	const repository = createProtectedResourceRepository({
		dataStore: store,
		settingsStore,
		logger: createModuleLogger('protection'),
		now,
		generateId,
	});
	const hierarchy = createHierarchyResolutionService({
		repository,
		logger: createModuleLogger('protection'),
		now,
		...(options.evaluationTimeoutMs === undefined
			? {}
			: { timeoutMs: options.evaluationTimeoutMs }),
	});
	const openAuthPage = vi.fn<(requestId: string) => Promise<void>>(async () => undefined);
	const verifyPassword = vi.fn(
		options.verifyPassword ??
			(async (): Promise<RateLimitedPasswordVerifyResult> => ({
				status: 'SUCCESS',
				credentialId: uuid(5),
			})),
	);
	const orchestrator = createOperationOrchestrator({
		records: operationRecords,
		accountManager,
		hierarchy,
		loadRules: (accountId, trace) => repository.listByAccount(accountId, trace),
		loadProtectionRevision: (trace) => settingsStore.loadProtectionRevision(trace),
		authorizationManager,
		passwordVerifier: { verify: verifyPassword },
		openAuthPage,
		resultVerifier: createOperationResultVerifier({
			observer: createUnavailableResultObserver('DRIVE_ADAPTER_NOT_AVAILABLE'),
		}),
		getLogHealth: () => sink.getStatus().health,
		logger: createModuleLogger('operations'),
		now,
		generateId,
		onError,
	});

	const ready = store.open().then(() => operationRecords.recoverInterrupted());
	ready.catch(onError);

	// runtime.onMessage（fakeBrowser の onMessage は sendResponse を扱えないため、受信口だけを用意する）
	type RuntimeMessageListener = Parameters<RuntimeListenPort['onMessage']['addListener']>[0];
	let onMessage: RuntimeMessageListener | null = null;
	listenForMessages(
		{
			onMessage: {
				addListener: (listener) => {
					onMessage = listener;
				},
				removeListener: () => {
					onMessage = null;
				},
			},
		},
		createMessageReceiver({
			policy: { extensionId: EXTENSION_ID, allowedOrigins: CONTENT_SCRIPT_ORIGINS },
			logger,
			handlers: {
				ERROR_REPORT: createErrorReportHandler(logger),
				ACCOUNT_IDENTIFY: createAccountIdentifyHandler({ accountManager, ready }),
				...createOperationMessageHandlers({ orchestrator, ready }),
			},
		}),
		onError,
	);

	/** Content Script（Drive のトップレベルフレーム）から送られた場合の sender */
	const sender = {
		id: EXTENSION_ID,
		tab: { id: TAB_ID, index: 0, active: true },
		frameId: 0,
		documentId: DOCUMENT_ID,
		documentLifecycle: 'active',
		url: `https://drive.google.com/drive/folders/${PROTECTED_FOLDER_ID}`,
		origin: 'https://drive.google.com',
	};

	let operationCount = 0;
	/** Content Script が遮断時に発行する操作識別子と Trace */
	const newOperation = () => {
		operationCount += 1;
		return {
			operationId: uuid(instance * 1_000 + operationCount),
			trace: {
				traceId: uuid(instance * 2_000 + operationCount),
				spanId: uuid(instance * 3_000 + operationCount),
				parentSpanId: null,
			},
		};
	};

	/** Content Script からメッセージを送り、Service Worker の応答を受け取る */
	const send = <T extends MessageType>(
		type: T,
		operation: ReturnType<typeof newOperation>,
		payload: RequestPayload<T>,
	): Promise<MessageResponse> =>
		new Promise((resolve) => {
			if (onMessage === null) throw new Error('メッセージの受信が開始されていません');
			onMessage(
				{
					channel: MESSAGE_CHANNEL,
					version: MESSAGE_PROTOCOL_VERSION,
					type,
					operationId: operation.operationId,
					trace: operation.trace,
					payload,
				} as RequestMessage<T>,
				sender,
				(response) => resolve(response as MessageResponse),
			);
		});

	const logStore = new IndexedDbLogStore(logDb);

	return {
		ready,
		faults,
		time,
		orchestrator,
		store,
		settingsStore,
		accountManager,
		authorizationManager,
		hierarchy,
		sink,
		logger,
		openAuthPage,
		verifyPassword,
		persistenceEvents,
		errors,
		globalScope,
		newOperation,
		send,
		/** 永続化されたログ（IndexedDB）。障害を注入していても読み取りは障害の対象外にする */
		async persistedLogs(): Promise<LogEntry[]> {
			const fault = faults.get('logs');
			faults.delete('logs');
			try {
				return await logStore.list();
			} finally {
				if (fault !== undefined) faults.set('logs', fault);
			}
		},
		/** 保存された操作記録 */
		async operationRecords() {
			return dataDb.table('operationRecords').toArray();
		},
		/** 認証画面に渡された認証要求 ID */
		lastAuthRequestId(): string {
			const call = openAuthPage.mock.calls.at(-1);
			if (call === undefined) throw new Error('認証画面が開かれていません');
			return call[0];
		},
		/** Service Worker の停止。メモリ上の状態（処理中の操作・認証許可）は失われる */
		stop() {
			uninstallCapture();
			stopTriggers();
			dataDb.close();
			logDb.close();
		},
	};
};

/** 状態を初期化した Service Worker を起動し、アカウントの識別と保護対象の登録まで済ませる */
export const startPreparedServiceWorker = async (
	options: Omit<ServiceWorkerOptions, 'state'> & { readonly state?: PersistentState } = {},
) => {
	const state = options.state ?? createPersistentState();
	const worker = startServiceWorker({ ...options, state });
	await worker.settingsStore.initialize();
	await worker.ready;
	const identified = await worker.accountManager.identify(TAB_ID, {
		email: 'alice@example.com',
		displayName: 'Alice Example',
		accountIndex: 0,
	});
	if (identified.status !== 'identified') throw new Error('アカウントを識別できません');
	const accountId = identified.account.id;
	await worker.store.put(
		'protectedResources',
		protectedResource({ accountId, resourceId: PROTECTED_FOLDER_ID }),
	);
	return { worker, state, accountId };
};

/** 削除操作（ゴミ箱へ移動）の判定要求 */
export const trashPayload = (
	accountId: string,
	screen: ScreenContext = FOLDER_SCREEN,
	resourceId = 'resource-1',
): RequestPayload<'OPERATION_EVALUATE'> => ({
	operation: 'TRASH',
	accountId,
	targets: [{ resourceId, resourceType: 'file', name: '報告書' }],
	screen,
});

/** 遮断を解除しない応答か（失敗応答、または DENY・未許可の応答） */
export const isBlocked = (response: MessageResponse): boolean => {
	if (!response.ok) return true;
	const payload = response.payload as { decision?: string; permitted?: boolean };
	if (payload.decision !== undefined) return payload.decision === 'DENY';
	if (payload.permitted !== undefined) return !payload.permitted;
	return false;
};

/** テスト間で chrome API のフェイクを初期化する */
export const resetBrowser = () => {
	fakeBrowser.reset();
};

export { fakeBrowser };
