import type { BrowserEnvironment } from '@/src/diagnostics/browser-environment';
import {
	checkAuthenticators,
	checkBrowserCompatibility,
	checkExtensionVersion,
	checkLogStorage,
	checkProtectionRules,
	checkServiceWorker,
	checkStorage,
} from '@/src/diagnostics/diagnostic-checks';
import {
	type DriveAdapterDiagnostics,
	UNCONNECTED_DRIVE_ADAPTER_DIAGNOSTICS,
} from '@/src/diagnostics/drive-adapter-diagnostics';
import {
	createDiagnosticsRunner,
	type DiagnosticsRunner,
} from '@/src/diagnostics/diagnostics-runner';
import { createLogStorageProbe, type LogStorageStats } from '@/src/logging/log-storage-probe';
import { DEFAULT_LOG_ROTATION_LIMITS } from '@/src/logging/log-rotation-policy';
import type { Logger } from '@/src/logging/logger';
import type { DataStore } from '@/src/storage/data-store';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import type { SettingsStore } from '@/src/storage/settings-store';

export type ExtensionPageDiagnosticsDependencies = {
	readonly extensionVersion: string;
	readonly environment: BrowserEnvironment;
	readonly storage: KeyValueStorage;
	readonly settingsStore: Pick<SettingsStore, 'load' | 'loadProtectionRevision'>;
	readonly dataStore: Pick<DataStore, 'open' | 'getAll'>;
	readonly logStore: LogStorageStats;
	readonly logger: Pick<Logger, 'log' | 'startTrace'>;
	readonly now: () => number;
	readonly generateId: () => string;
	/** Drive の実画面を使う診断項目。省略時は未接続（UNKNOWN）として扱う */
	readonly driveAdapter?: DriveAdapterDiagnostics;
	readonly timeoutMs?: number;
};

/**
 * 管理画面（UI-013）から実行する診断を組み立てる（要件 FR-024）。
 * 拡張機能ページは Service Worker と同じオリジンのため、同じ chrome.storage.local と IndexedDB を直接確認できる。
 */
export const createExtensionPageDiagnostics = (
	deps: ExtensionPageDiagnosticsDependencies,
): DiagnosticsRunner => {
	const driveAdapter = deps.driveAdapter ?? UNCONNECTED_DRIVE_ADAPTER_DIAGNOSTICS;
	const logStorageProbe = createLogStorageProbe(deps.logStore, {
		maxEntries: DEFAULT_LOG_ROTATION_LIMITS.maxCount,
		maxBytes: DEFAULT_LOG_ROTATION_LIMITS.maxBytes,
	});
	return createDiagnosticsRunner({
		logger: deps.logger,
		now: deps.now,
		timeoutMs: deps.timeoutMs,
		checks: {
			EXTENSION_VERSION: () => checkExtensionVersion(deps.extensionVersion),
			BROWSER_COMPATIBILITY: () => checkBrowserCompatibility(deps.environment),
			CONTENT_SCRIPT: driveAdapter.checkContentScript,
			SERVICE_WORKER: () => checkServiceWorker(deps.settingsStore),
			ACCOUNT_IDENTIFICATION: driveAdapter.checkAccountIdentification,
			PROTECTION_RULES: () =>
				checkProtectionRules({ settingsStore: deps.settingsStore, dataStore: deps.dataStore }),
			AUTHENTICATOR: () =>
				checkAuthenticators({
					dataStore: deps.dataStore,
					webAuthnSupported: deps.environment.webAuthnSupported,
				}),
			STORAGE: () =>
				checkStorage({
					storage: deps.storage,
					dataStore: deps.dataStore,
					generateId: deps.generateId,
				}),
			LOG_STORAGE: () => checkLogStorage(logStorageProbe),
			UI_ADAPTER: driveAdapter.checkUiAdapter,
		},
	});
};
