import { ExtensionPage } from '@/src/components/extension-page';
import { InitialSetupPage } from '@/src/components/initial-setup-page';
import { installLoggerErrorCapture } from '@/src/logging/global-error-handler';
import { IndexedDbLogQuery } from '@/src/logging/indexed-db-log-query';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase } from '@/src/logging/log-database';
import { createLogger } from '@/src/logging/logger';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import { createAuthSettingsRuntime } from '@/src/operations/create-auth-settings-runtime';
import { createInitialSetupRuntime } from '@/src/operations/create-initial-setup-runtime';
import { createProtectedResourceGateway } from '@/src/operations/protected-resource-gateway';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { createChromeLocalStorage } from '@/src/storage/key-value-storage';
import { createSettingsStore } from '@/src/storage/settings-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/src/assets/tailwind.css';

const extensionVersion = browser.runtime.getManifest().version;

// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
installLoggerErrorCapture({
	target: window,
	logger: createPersistentLogger({ module: 'setup', extensionVersion }),
	executionContext: 'extension-page',
});

const root = document.getElementById('root');
if (!root) {
	throw new Error('root 要素が見つかりません');
}

// 拡張機能ページは Service Worker と同じオリジンなので、同じ IndexedDB・chrome.storage.local を直接使う
const logDatabase = createLogDatabase();
const logSink = new IndexedDbLogStore(logDatabase);
const createModuleLogger = (module: string) =>
	createLogger({
		module,
		sink: logSink,
		extensionVersion,
		now: () => Date.now(),
		generateId: () => crypto.randomUUID(),
	});
const logger = createModuleLogger('ui.setup');
const storage = createChromeLocalStorage();
const storageLog = createStorageLog(createModuleLogger('storage'));
const dataStore = createDataStore({ db: createDataDatabase(), storageLog });

// 認証方式の登録・リカバリーコードの発行（#56）。パスワード等はこのページ内だけで扱う
const authSettings = createAuthSettingsRuntime({ sink: logSink, extensionVersion });

// 保護ルールの更新は Service Worker の単一の経路から行うため、設定画面と同じく
// 変更処理（changes）は Service Worker との通信路を接続するまで null とする（登録は適用しない、Fail Closed）
const protectedResourceGateway = createProtectedResourceGateway({
	loadResources: () => dataStore.getAll('protectedResources'),
	loadAccounts: () => dataStore.getAll('googleAccounts'),
	changes: null,
});

// 初期セットアップ状態は設定ストア（#29）に保存し、Service Worker が変更通知で拡張機能の状態に反映する
const setup = createInitialSetupRuntime({
	storage,
	settingsStore: createSettingsStore({ storage, storageLog }),
	dataStore,
	authSettings,
	logQuery: new IndexedDbLogQuery(logDatabase),
	logger: createModuleLogger('setup'),
});

// 一般設定の永続化は設定ストア（#29）で chrome.storage.local 実装に差し替える
createRoot(root).render(
	<StrictMode>
		<ExtensionPage store={createInMemoryGeneralSettingsStore()} titleKey="page.setup.title">
			<InitialSetupPage
				service={setup}
				authSettings={authSettings}
				protectedResources={protectedResourceGateway}
				logger={logger}
			/>
		</ExtensionPage>
	</StrictMode>,
);
