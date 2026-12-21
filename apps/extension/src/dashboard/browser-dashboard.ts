import { createDashboardDataSource } from '@/src/dashboard/dashboard-data-source';
import type { DashboardDataSource } from '@/src/dashboard/dashboard-snapshot';
import { loadStoredExtensionState } from '@/src/dashboard/stored-extension-state';
import { IndexedDbLogQuery } from '@/src/logging/indexed-db-log-query';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase } from '@/src/logging/log-database';
import { DEFAULT_LOG_ROTATION_LIMITS } from '@/src/logging/log-rotation-policy';
import { createLogger, type Logger } from '@/src/logging/logger';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { createChromeLocalStorage } from '@/src/storage/key-value-storage';
import { createStorageLog } from '@/src/storage/storage-log';

/**
 * 拡張機能ページ（ポップアップ・ダッシュボード）用に、本番の取得元を組み立てる。
 *
 * 拡張機能ページは Service Worker と同じオリジンなので、同じ chrome.storage.local・IndexedDB を直接読める。
 * ここでは読み取りだけを行い、設定・保護対象・ログを変更しない。
 */

export type BrowserUiContext = {
	/** 取得失敗などを記録する共通 Logger（ログ用 IndexedDB に保存する） */
	readonly logger: Logger;
	readonly loadExtensionState: () => ReturnType<typeof loadStoredExtensionState>;
	readonly createDashboardDataSource: () => DashboardDataSource;
};

export const createBrowserUiContext = (
	module: string,
	extensionVersion: string,
): BrowserUiContext => {
	const logDatabase = createLogDatabase();
	const logStore = new IndexedDbLogStore(logDatabase);
	const logger = createLogger({
		module,
		sink: logStore,
		extensionVersion,
		now: () => Date.now(),
		generateId: () => crypto.randomUUID(),
	});
	const storage = createChromeLocalStorage();
	const loadExtensionState = () => loadStoredExtensionState(storage);

	const createDashboard = (): DashboardDataSource => {
		const dataStore = createDataStore({
			db: createDataDatabase(),
			storageLog: createStorageLog(logger),
		});
		return createDashboardDataSource({
			ports: {
				loadExtensionState,
				countProtectedResources: async () => (await dataStore.getAll('protectedResources')).length,
				listAccounts: () => dataStore.getAll('googleAccounts'),
				listOperationRecords: () => dataStore.getAll('operationRecords'),
				// 診断（#64）で最終診断日時を保存するまでは、未実施として表示する
				loadLastDiagnosticAt: async () => null,
				logQuery: new IndexedDbLogQuery(logDatabase),
				logStats: logStore,
			},
			logger,
			now: () => Date.now(),
			extensionVersion,
			logLimits: DEFAULT_LOG_ROTATION_LIMITS,
		});
	};

	return { logger, loadExtensionState, createDashboardDataSource: createDashboard };
};
