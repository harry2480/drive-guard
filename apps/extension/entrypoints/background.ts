import { browser } from 'wxt/browser';
import {
	createLogPersistenceEventRelay,
	startExtensionState,
} from '@/src/extension-state/start-extension-state';
import { installLoggerErrorCapture, reportUnloggedError } from '@/src/logging/global-error-handler';
import { createLogDatabase } from '@/src/logging/log-database';
import { createLogger } from '@/src/logging/logger';
import { ResilientLogSink } from '@/src/logging/resilient-log-sink';
import { startLogRotation } from '@/src/logging/start-log-rotation';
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
import { createOperationRecordManager } from '@/src/operations/operation-record-manager';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import {
	createChromeLocalStorage,
	createChromeSessionStorage,
} from '@/src/storage/key-value-storage';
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
	});
	notificationService.connectExtensionState(extensionState.manager);
	const logger = createModuleLogger('background');

	// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
	installLoggerErrorCapture({ target: self, logger, executionContext: 'service-worker' });

	// Content Script で捕捉した未処理エラーを受け取って記録する。
	// 削除操作の判定・認証許可の管理は以降の Issue でハンドラーを追加する
	listenForMessages(
		browser.runtime,
		createMessageReceiver({
			policy: { extensionId: browser.runtime.id, allowedOrigins: CONTENT_SCRIPT_ORIGINS },
			logger,
			handlers: { ERROR_REPORT: createErrorReportHandler(logger) },
		}),
		(error) => reportUnloggedError(error, null),
	);

	// 前回実行時に完了しなかった処理を中断として記録する（AC-047）
	const store = createDataStore({
		db: createDataDatabase(),
		storageLog: createStorageLog(createModuleLogger('storage')),
	});
	const operationRecords = createOperationRecordManager({
		store,
		logger,
		now: Date.now,
		generateId,
	});
	store
		.open()
		.then(() => operationRecords.recoverInterrupted())
		.catch((error: unknown) => reportUnloggedError(error, null));
});
