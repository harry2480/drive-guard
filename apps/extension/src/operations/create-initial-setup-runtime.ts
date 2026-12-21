import { loadStoredExtensionState } from '@/src/dashboard/stored-extension-state';
import type { LogQuerySource } from '@/src/logging/log-query';
import { collectTraceEntries } from '@/src/logging/log-trace';
import type { Logger } from '@/src/logging/logger';
import type { AuthSettingsService } from '@/src/operations/auth-settings-service';
import {
	createInitialSetupService,
	type InitialSetupService,
} from '@/src/operations/initial-setup-service';
import type { DataStore } from '@/src/storage/data-store';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import type { SettingsStore } from '@/src/storage/settings-store';
import { createSetupProgressStore } from '@/src/storage/setup-progress-store';

export type InitialSetupRuntimeOptions = {
	/** chrome.storage.local */
	readonly storage: KeyValueStorage;
	readonly settingsStore: Pick<SettingsStore, 'load' | 'saveSetupStatus'>;
	readonly dataStore: Pick<DataStore, 'getAll'>;
	readonly authSettings: Pick<AuthSettingsService, 'getStatus'>;
	/** ログの読み戻しに使う取得元（ログ一覧と同じ IndexedDB） */
	readonly logQuery: LogQuerySource;
	readonly logger: Pick<Logger, 'log' | 'startTrace'>;
};

/**
 * 初期セットアップ画面（UI-001）で使う InitialSetupService を本番の取得元で組み立てる。
 *
 * 拡張機能ページは Service Worker と同じオリジンなので、同じ chrome.storage.local・IndexedDB を直接使う。
 * 初期セットアップ状態は設定ストア（#29）で保存し、Service Worker は chrome.storage.local の変更通知で
 * 拡張機能の状態に反映する（start-extension-state.ts）。
 */
export const createInitialSetupRuntime = ({
	storage,
	settingsStore,
	dataStore,
	authSettings,
	logQuery,
	logger,
}: InitialSetupRuntimeOptions): InitialSetupService =>
	createInitialSetupService({
		ports: {
			loadSetupStatus: async () => (await settingsStore.load()).setupStatus,
			saveSetupStatus: (status) => settingsStore.saveSetupStatus(status),
			progress: createSetupProgressStore(storage),
			listAccounts: () => dataStore.getAll('googleAccounts'),
			getAuthStatus: () => authSettings.getStatus(),
			listProtectedResources: () => dataStore.getAll('protectedResources'),
			loadExtensionState: () => loadStoredExtensionState(storage),
			findLogEvents: async (traceId) =>
				(await collectTraceEntries(logQuery, traceId)).entries.map((entry) => entry.event),
		},
		logger,
		now: () => Date.now(),
	});
