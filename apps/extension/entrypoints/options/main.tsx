import { AuthRecoverySettings } from '@/src/components/auth-recovery-settings';
import { DiagnosticsPage } from '@/src/components/diagnostics-page';
import { ExtensionPage } from '@/src/components/extension-page';
import { collectBrowserEnvironment } from '@/src/diagnostics/browser-environment';
import { createExtensionPageDiagnostics } from '@/src/diagnostics/create-extension-page-diagnostics';
import { installLoggerErrorCapture } from '@/src/logging/global-error-handler';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import { GeneralSettingsPage } from '@/src/components/general-settings-page';
import { LogListPage } from '@/src/components/log-list-page';
import type { NotificationSource } from '@/src/components/notification-panel';
import { NotificationPanel } from '@/src/components/notification-panel';
import {
	createNotificationStore,
	subscribeNotificationChanges,
} from '@/src/notifications/notification-store';
import {
	createChromeLocalStorage,
	createChromeSessionStorage,
} from '@/src/storage/key-value-storage';
import { createSettingsStore } from '@/src/storage/settings-store';
import { ProtectionSettingsTransferPanel } from '@/src/components/protection-settings-transfer-panel';
import { createPageProtectionSettingsTransfer } from '@/src/operations/create-page-protection-settings-transfer';
import { ProtectedResourcesPage } from '@/src/components/protected-resources-page';
import { createProtectedResourceGateway } from '@/src/operations/protected-resource-gateway';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { IndexedDbLogQuery } from '@/src/logging/indexed-db-log-query';
import { createIndexedDbLogBatchReader } from '@/src/logging/indexed-db-log-reader';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase } from '@/src/logging/log-database';
import { createLogExporter } from '@/src/logging/log-export';
import { createLogger } from '@/src/logging/logger';
import { createAuthSettingsRuntime } from '@/src/operations/create-auth-settings-runtime';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/src/assets/tailwind.css';

// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
installLoggerErrorCapture({
	target: window,
	logger: createPersistentLogger({
		module: 'options',
		extensionVersion: browser.runtime.getManifest().version,
	}),
	executionContext: 'extension-page',
});

const root = document.getElementById('root');
if (!root) {
	throw new Error('root 要素が見つかりません');
}

// 拡張機能ページは Service Worker と同じオリジンなので、同じ IndexedDB のログを直接読める
const logDatabase = createLogDatabase();
const logQuery = new IndexedDbLogQuery(logDatabase);
const logger = createLogger({
	module: 'ui.logs',
	sink: new IndexedDbLogStore(logDatabase),
	extensionVersion: browser.runtime.getManifest().version,
	now: () => Date.now(),
	generateId: () => crypto.randomUUID(),
});
// 認証設定・リカバリー（UI-008・UI-009）。パスワード等はこのページ内だけで扱う
const logSink = new IndexedDbLogStore(logDatabase);
const authSettings = createAuthSettingsRuntime({
	sink: logSink,
	extensionVersion: browser.runtime.getManifest().version,
});
const authSettingsLogger = createLogger({
	module: 'ui.auth_settings',
	sink: logSink,
	extensionVersion: browser.runtime.getManifest().version,
	now: () => Date.now(),
	generateId: () => crypto.randomUUID(),
});
const logExporter = createLogExporter({
	readBatches: createIndexedDbLogBatchReader(logDatabase),
	logger,
	now: () => Date.now(),
});

// エラー・警告（要件 FR-043）。Service Worker が chrome.storage.session に保存した通知を表示する
const notificationStore = createNotificationStore(createChromeSessionStorage());
const notificationSource: NotificationSource = {
	load: () => notificationStore.load(),
	subscribe: (listener) =>
		subscribeNotificationChanges(browser.storage.session.onChanged, listener),
};
// 保護対象は同じオリジンの IndexedDB から読む。保護ルールの更新は Service Worker の単一の経路から行うため、
// 変更処理（changes）は Service Worker との通信路を接続するまで null とし、登録・変更・解除は適用しない（Fail Closed）
const dataStore = createDataStore({
	db: createDataDatabase(),
	storageLog: createStorageLog(logger),
});
const protectedResourceGateway = createProtectedResourceGateway({
	loadResources: () => dataStore.getAll('protectedResources'),
	loadAccounts: () => dataStore.getAll('googleAccounts'),
	changes: null,
});

// 診断（UI-013）。Drive の実画面を使う項目は Drive Adapter の実装後に driveAdapter で接続する
const chromeLocalStorage = createChromeLocalStorage();
const diagnostics = createExtensionPageDiagnostics({
	extensionVersion: browser.runtime.getManifest().version,
	environment: collectBrowserEnvironment(globalThis, browser.storage?.local !== undefined),
	storage: chromeLocalStorage,
	settingsStore: createSettingsStore({
		storage: chromeLocalStorage,
		storageLog: createStorageLog(logger),
	}),
	dataStore,
	logStore: logSink,
	logger: createLogger({
		module: 'diagnostics',
		sink: logSink,
		extensionVersion: browser.runtime.getManifest().version,
		now: () => Date.now(),
		generateId: () => crypto.randomUUID(),
	}),
	now: () => Date.now(),
	generateId: () => crypto.randomUUID(),
});

// 一般設定の永続化は設定ストア（#29）で chrome.storage.local 実装に差し替える
createRoot(root).render(
	<StrictMode>
		<ExtensionPage store={createInMemoryGeneralSettingsStore()} titleKey="page.options.title">
			<NotificationPanel source={notificationSource} />
			<GeneralSettingsPage />
			<AuthRecoverySettings service={authSettings} logger={authSettingsLogger} />
			<ProtectedResourcesPage gateway={protectedResourceGateway} logger={logger} />
			<LogListPage source={logQuery} logger={logger} exporter={logExporter} />
			<ProtectionSettingsTransferPanel transfer={createPageProtectionSettingsTransfer(logger)} />
			<DiagnosticsPage runner={diagnostics} />
		</ExtensionPage>
	</StrictMode>,
);
