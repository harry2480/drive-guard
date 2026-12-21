import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import type { Logger } from '@/src/logging/logger';
import {
	createProtectionSettingsTransfer,
	type ProtectionSettingsTransfer,
} from '@/src/operations/protection-settings-transfer';
import { createSettingsChangeGate } from '@/src/operations/settings-change-gate';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { createChromeLocalStorage } from '@/src/storage/key-value-storage';
import { createProtectedResourceRepository } from '@/src/storage/protected-resource-repository';
import { createSettingsStore } from '@/src/storage/settings-store';
import { createStorageLog } from '@/src/storage/storage-log';

/**
 * 拡張機能ページ（設定画面）で使う保護設定のインポート・エクスポート処理を、実際のストレージで組み立てる。
 *
 * 拡張機能ページは Service Worker と同じオリジンなので、同じ IndexedDB・chrome.storage.local を直接使える。
 * 認証許可マネージャーはこのページ内のものを使う。追加認証画面（UI-007）と接続するまでは
 * このページで認証許可を発行しないため、保護を縮小するインポートは適用されない（Fail Closed）。
 */
export const createPageProtectionSettingsTransfer = (
	logger: Logger,
): ProtectionSettingsTransfer => {
	const now = () => Date.now();
	const generateId = () => crypto.randomUUID();
	const storageLog = createStorageLog(logger);
	const dataStore = createDataStore({ db: createDataDatabase(), storageLog });
	const settingsStore = createSettingsStore({ storage: createChromeLocalStorage(), storageLog });
	return createProtectionSettingsTransfer({
		source: { listAll: (trace) => dataStore.getAll('protectedResources', trace) },
		repository: createProtectedResourceRepository({
			dataStore,
			settingsStore,
			logger,
			now,
			generateId,
		}),
		gate: createSettingsChangeGate({
			authorizationManager: createAuthorizationManager({ logger, now, generateId }),
			logger,
		}),
		logger,
		now,
	});
};
