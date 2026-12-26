import { browser } from 'wxt/browser';
import { createAccountManager } from '@/src/accounts/account-manager';
import { createAccountIdentifyHandler } from '@/src/accounts/account-message-handler';
import { createAuthFailureTracker } from '@/src/auth/auth-failure-tracker';
import { createPasswordAuthenticator } from '@/src/auth/password-authenticator';
import { createRateLimitedPasswordVerifier } from '@/src/auth/rate-limited-password-verifier';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import { startGrantRevocationTriggers } from '@/src/authorization/grant-revocation-triggers';
import {
	createLogPersistenceEventRelay,
	startExtensionState,
} from '@/src/extension-state/start-extension-state';
import { installLoggerErrorCapture, reportUnloggedError } from '@/src/logging/global-error-handler';
import { createLogDatabase } from '@/src/logging/log-database';
import { createLogger } from '@/src/logging/logger';
import { ResilientLogSink } from '@/src/logging/resilient-log-sink';
import { startLogRotation } from '@/src/logging/start-log-rotation';
import { SELECTION_READ_REQUEST } from '@/src/messaging/selection-read-contract';
import { createErrorReportHandler } from '@/src/messaging/error-report';
import { createMessageReceiver } from '@/src/messaging/message-receiver';
import { createNotificationCenter } from '@/src/notifications/notification-center';
import { NOTIFICATIONS_MODULE } from '@/src/notifications/notification-policy';
import {
	createNotificationService,
	createNotifyingLogSink,
	type NotificationService,
} from '@/src/notifications/notification-service';
import { createNotificationStore } from '@/src/notifications/notification-store';
import { listenForMessages } from '@/src/messaging/runtime-messaging';
import { CONTENT_SCRIPT_ORIGINS } from '@/src/messaging/verify-sender';
import { createAuthRequestPortServer } from '@/src/operations/auth-request-port';
import { createAuthWindowLauncher } from '@/src/operations/auth-window';
import { createHierarchyResolutionService } from '@/src/operations/hierarchy-resolution-service';
import { createOperationMessageHandlers } from '@/src/operations/operation-message-handlers';
import { createOperationOrchestrator } from '@/src/operations/operation-orchestrator';
import {
	createOperationResultVerifier,
	createUnavailableResultObserver,
} from '@/src/operations/operation-result-verifier';
import { createOperationRecordManager } from '@/src/operations/operation-record-manager';
import { createSelectionRegistrationPortServer } from '@/src/operations/selection-registration-port';
import { createSelectionRegistrationService } from '@/src/operations/selection-registration-service';
import { createSettingsChangeGate } from '@/src/operations/settings-change-gate';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import {
	createChromeLocalStorage,
	createChromeSessionStorage,
} from '@/src/storage/key-value-storage';
import { createProtectedResourceRepository } from '@/src/storage/protected-resource-repository';
import { createSettingsStore } from '@/src/storage/settings-store';
import { createStorageLog } from '@/src/storage/storage-log';

export default defineBackground(() => {
	const extensionVersion = browser.runtime.getManifest().version;
	const generateId = () => crypto.randomUUID();

	// ログローテーション（起動時・定期実行・容量上限接近時、要件 FR-036）。
	// イベントリスナーは Service Worker の起動直後に同期的に登録する
	const rotation = startLogRotation({
		db: createLogDatabase(),
		alarms: browser.alarms,
		runtime: browser.runtime,
		extensionVersion,
		now: Date.now,
		generateId,
		onError: (error) => {
			// 失敗は Logger にも記録を試みる。記録自体の失敗も含めてここで通知する
			console.error('[LOG_ROTATION_FAILED] ログローテーションに失敗しました', error);
		},
	});

	// 容量上限接近時のローテーションが効く sink を、保存失敗時の制御（FR-044）で包む。
	// 保存失敗・復旧のイベントは拡張機能状態（DEGRADED・ERROR、要件 13.3）に反映する
	const logPersistenceEvents = createLogPersistenceEventRelay();
	const sink = new ResilientLogSink({
		primary: rotation.sink,
		now: Date.now,
		onEvent: (event) => {
			if (event.type === 'LOG_PERSISTENCE_FAILED') {
				console.error('[LOG_PERSIST_FAILED] ログを永続化できません', event.reason);
			}
			logPersistenceEvents.onEvent(event);
		},
	});

	// エラー通知（要件 FR-043）。記録されるログから通知を作り、同一原因の連続通知を抑制する。
	// ログは通知処理の結果に関係なく保存先に渡す（AC-067）
	let notifications: NotificationService | null = null;
	const notifyingSink = createNotifyingLogSink(sink, (entry) =>
		notifications?.handleLogEntry(entry),
	);
	const createModuleLogger = (module: string) =>
		createLogger({ module, sink: notifyingSink, extensionVersion, now: Date.now, generateId });
	notifications = createNotificationService({
		center: createNotificationCenter({
			now: Date.now,
			generateId,
			// 通知自身によるバッジ表示の異常は、保護機能に影響する異常として表示しない
			ignoredIssueSources: ['ERROR_NOTIFICATION'],
		}),
		store: createNotificationStore(createChromeSessionStorage()),
		logger: createModuleLogger(NOTIFICATIONS_MODULE),
	});
	const notificationService = notifications;
	void notificationService.start();

	// 拡張機能の状態管理とバッジ表示（要件 13.3・13.4）
	const extensionState = startExtensionState({
		action: browser.action,
		storage: createChromeLocalStorage(),
		createLogger: createModuleLogger,
		relay: logPersistenceEvents,
		onIssuesChanged: (issues) => notificationService.syncIssues(issues),
		localStorageChanges: browser.storage.local.onChanged,
	});
	notificationService.connectExtensionState(extensionState.manager);
	const logger = createModuleLogger('background');

	// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
	installLoggerErrorCapture({ target: self, logger, executionContext: 'service-worker' });

	const onError = (error: unknown) => reportUnloggedError(error, null);

	const storageLog = createStorageLog(createModuleLogger('storage'));
	const store = createDataStore({ db: createDataDatabase(), storageLog });
	const settingsStore = createSettingsStore({ storage: createChromeLocalStorage(), storageLog });
	const operationRecords = createOperationRecordManager({
		store,
		logger,
		now: Date.now,
		generateId,
	});

	// 認証許可（#45）と失効トリガー（#46、FR-015）。タブ終了・遷移・アカウント切替・保護設定変更で失効させる。
	// イベントリスナーは Service Worker の起動直後に同期的に登録する
	const accountManager = createAccountManager({
		dataStore: store,
		logger: createModuleLogger('accounts'),
		now: Date.now,
		generateId,
	});
	const authorizationManager = createAuthorizationManager({
		logger: createModuleLogger('authorization'),
		now: Date.now,
		generateId,
	});
	startGrantRevocationTriggers({
		authorizationManager,
		accountManager,
		tabs: browser.tabs,
		storage: browser.storage,
		onError,
	});

	// 操作処理フロー（#48、要件 7.3・7.4）
	const authPageUrl = browser.runtime.getURL('/auth.html');
	const authWindows = createAuthWindowLauncher({
		windows: browser.windows,
		authPageUrl,
		// 認証画面のウィンドウを閉じたら、認証待ちの操作をキャンセルとして扱う（AC-021・AC-038）
		onClosed: (requestId) => {
			orchestrator.cancelAuthentication(requestId, 'WINDOW_CLOSED').catch(onError);
		},
	});
	const repository = createProtectedResourceRepository({
		dataStore: store,
		settingsStore,
		logger: createModuleLogger('protection'),
		now: Date.now,
		generateId,
	});
	const authLogger = createModuleLogger('auth');
	const hierarchy = createHierarchyResolutionService({
		repository,
		logger: createModuleLogger('protection'),
		now: Date.now,
	});
	const orchestrator = createOperationOrchestrator({
		records: operationRecords,
		accountManager,
		hierarchy,
		loadRules: (accountId, trace) => repository.listByAccount(accountId, trace),
		loadProtectionRevision: (trace) => settingsStore.loadProtectionRevision(trace),
		authorizationManager,
		passwordVerifier: createRateLimitedPasswordVerifier({
			authenticator: createPasswordAuthenticator({
				dataStore: store,
				logger: authLogger,
				now: Date.now,
				generateId,
				randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
			}),
			tracker: createAuthFailureTracker({ dataStore: store, logger: authLogger, now: Date.now }),
		}),
		openAuthPage: (requestId) => authWindows.open(requestId),
		// Drive の画面からの結果確認は Drive Adapter の実装後に差し替える。
		// それまでは確認手段がないため、成功の報告も UNKNOWN として記録する（要件 7.5、AC-048）
		resultVerifier: createOperationResultVerifier({
			observer: createUnavailableResultObserver('DRIVE_ADAPTER_NOT_AVAILABLE'),
		}),
		getLogHealth: () => sink.getStatus().health,
		logger: createModuleLogger('operations'),
		now: Date.now,
		generateId,
		onError,
	});

	// 追加認証画面（UI-007）との接続。送信元が auth.html であることを検証し、切断はキャンセルとして扱う
	const authPort = createAuthRequestPortServer({
		orchestrator,
		extensionId: browser.runtime.id,
		authPageUrl,
		logger: authLogger,
		onError,
	});
	browser.runtime.onConnect.addListener((port) => {
		authPort.handleConnect(port);
		selectionPort.handleConnect(port);
	});

	// 前回実行時に完了しなかった処理を中断として記録する（AC-047）。
	// 操作処理フローは、この準備が終わってから新しい操作を受け付ける
	const ready = store.open().then(() => operationRecords.recoverInterrupted());
	ready.catch(onError);

	// Google Drive で選択中のリソースの登録（FR-002）。ポップアップからの要求で、タブの Content Script から選択を読み取る
	const selectionLogger = createModuleLogger('protection');
	const selectionPort = createSelectionRegistrationPortServer({
		service: createSelectionRegistrationService({
			// Content Script はトップレベルフレームでのみ動作する
			requestSelection: (tabId) =>
				browser.tabs.sendMessage(tabId, SELECTION_READ_REQUEST, { frameId: 0 }),
			accountManager,
			repository,
			hierarchy,
			gate: createSettingsChangeGate({ authorizationManager, logger: selectionLogger }),
			ready,
			logger: selectionLogger,
			generateId,
		}),
		extensionId: browser.runtime.id,
		popupUrl: browser.runtime.getURL('/popup.html'),
		logger: selectionLogger,
		onError,
	});

	// Content Script からのメッセージ（未処理エラーの報告、アカウントの識別、操作の判定・再実行・結果報告）
	listenForMessages(
		browser.runtime,
		createMessageReceiver({
			policy: { extensionId: browser.runtime.id, allowedOrigins: CONTENT_SCRIPT_ORIGINS },
			logger,
			handlers: {
				ERROR_REPORT: createErrorReportHandler(logger),
				ACCOUNT_IDENTIFY: createAccountIdentifyHandler({ accountManager, ready }),
				...createOperationMessageHandlers({ orchestrator, ready }),
			},
		}),
		onError,
	);
});
