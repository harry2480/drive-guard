import type { BrowserEnvironment } from '@/src/diagnostics/browser-environment';
import { type DiagnosticFinding, pass } from '@/src/diagnostics/diagnostic-result';
import type { LogStorageCheckResult } from '@/src/logging/resilient-log-sink';
import { createProtectedResourceKey } from '@/src/schemas/protected-resource';
import type { ExtensionState } from '@/src/schemas/local-settings';
import type { DataStore } from '@/src/storage/data-store';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import type { SettingsStore } from '@/src/storage/settings-store';

/**
 * 拡張機能ページから実行できる診断項目（要件 FR-024）。
 *
 * どの診断も Google Drive のファイルを操作しない。ストレージの読み書き確認だけは、
 * 診断用のキーに値を書き込み、読み戻したあとで削除する。
 * 読み込み・検証の失敗は例外のまま投げ、診断処理（diagnostics-runner）で FAIL として記録する。
 */

/** manifest の version の形式（1〜4個の 0〜65535 の整数をドットで区切る） */
const MANIFEST_VERSION_PATTERN = /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/;

export const checkExtensionVersion = async (version: string): Promise<DiagnosticFinding> =>
	MANIFEST_VERSION_PATTERN.test(version)
		? pass(version)
		: { status: 'FAIL', reason: 'INVALID_VERSION', errorCode: 'INIT_FAILED' };

/**
 * ブラウザの互換性。必要な API が欠けていれば FAIL、Chromium 系と判別できなければ WARN。
 * 対応バージョン（公開時点の最新安定版と直前のメジャーバージョン、要件 2章）は実行時に判定できないため扱わない
 */
export const checkBrowserCompatibility = async (
	environment: BrowserEnvironment,
): Promise<DiagnosticFinding> => {
	const missing = Object.entries(environment.features)
		.filter(([, available]) => !available)
		.map(([name]) => name);
	if (missing.length > 0) {
		return {
			status: 'FAIL',
			reason: 'MISSING_FEATURES',
			detail: missing.join(', '),
			errorCode: 'UI_INCOMPATIBLE',
		};
	}
	if (environment.chromiumMajorVersion === null) {
		return { status: 'WARN', reason: 'UNSUPPORTED_BROWSER' };
	}
	return pass(`Chromium ${environment.chromiumMajorVersion}`);
};

/** Service Worker が決定・保存した拡張機能の状態（要件 13.3）から、Service Worker の動作状態を判定する */
const SERVICE_WORKER_FINDINGS: Readonly<Record<ExtensionState, DiagnosticFinding>> = {
	ACTIVE: pass('ACTIVE'),
	SETUP_REQUIRED: { status: 'WARN', reason: 'SETUP_REQUIRED', detail: 'SETUP_REQUIRED' },
	INITIALIZING: { status: 'WARN', reason: 'STATE_INITIALIZING', detail: 'INITIALIZING' },
	DEGRADED: { status: 'WARN', reason: 'STATE_DEGRADED', detail: 'DEGRADED' },
	ERROR: { status: 'FAIL', reason: 'STATE_ERROR', detail: 'ERROR', errorCode: 'INIT_FAILED' },
};

export const checkServiceWorker = async (
	settingsStore: Pick<SettingsStore, 'load'>,
): Promise<DiagnosticFinding> => {
	const { extensionState } = await settingsStore.load();
	return SERVICE_WORKER_FINDINGS[extensionState];
};

/**
 * 保護ルールの整合性。リビジョンと保護対象を読み込み（読み込み時に Zod で検証される）、
 * 一意キーの重複と、保護対象があるのにリビジョンが一度も進んでいない状態を検出する
 */
export const checkProtectionRules = async (deps: {
	readonly settingsStore: Pick<SettingsStore, 'loadProtectionRevision'>;
	readonly dataStore: Pick<DataStore, 'getAll'>;
}): Promise<DiagnosticFinding> => {
	const revision = await deps.settingsStore.loadProtectionRevision();
	const resources = await deps.dataStore.getAll('protectedResources');
	const keys = new Set(resources.map(createProtectedResourceKey));
	const detail = `revision ${revision}, ${resources.length} rules`;
	if (keys.size !== resources.length) {
		return { status: 'FAIL', reason: 'DUPLICATE_RULES', detail, errorCode: 'PROTECTION_UNKNOWN' };
	}
	if (resources.length > 0 && revision === 0) {
		return { status: 'WARN', reason: 'REVISION_INCONSISTENT', detail };
	}
	return pass(detail);
};

/** 認証器の利用可否。登録済みの認証情報があり、WebAuthn の認証情報は API が使える場合に PASS */
export const checkAuthenticators = async (deps: {
	readonly dataStore: Pick<DataStore, 'getAll'>;
	readonly webAuthnSupported: boolean;
}): Promise<DiagnosticFinding> => {
	const credentials = await deps.dataStore.getAll('authCredentials');
	const passwordCount = credentials.filter((credential) => credential.type === 'password').length;
	const webAuthnCount = credentials.length - passwordCount;
	const detail = `password ${passwordCount}, webauthn ${webAuthnCount}`;
	if (credentials.length === 0) {
		return { status: 'WARN', reason: 'NO_CREDENTIAL', detail };
	}
	if (webAuthnCount > 0 && !deps.webAuthnSupported) {
		return {
			status: passwordCount > 0 ? 'WARN' : 'FAIL',
			reason: 'WEBAUTHN_UNAVAILABLE',
			detail,
			errorCode: 'AUTHENTICATOR_UNAVAILABLE',
		};
	}
	return pass(detail);
};

/** ストレージの読み書き確認に使う chrome.storage.local のキー。設定のキーと重ならない */
export const STORAGE_PROBE_KEY = 'diagnosticsStorageProbe';

/**
 * ストレージの読み書き。chrome.storage.local に確認用の値を書き込んで読み戻し、削除する。
 * IndexedDB（保護設定・認証情報などのデータ）は開けることを確認する
 */
export const checkStorage = async (deps: {
	readonly storage: KeyValueStorage;
	readonly dataStore: Pick<DataStore, 'open'>;
	readonly generateId: () => string;
}): Promise<DiagnosticFinding> => {
	const token = deps.generateId();
	await deps.storage.set({ [STORAGE_PROBE_KEY]: token });
	let readBack: unknown;
	try {
		readBack = (await deps.storage.get([STORAGE_PROBE_KEY]))[STORAGE_PROBE_KEY];
	} finally {
		await deps.storage.remove([STORAGE_PROBE_KEY]);
	}
	if (readBack !== token) {
		return { status: 'FAIL', reason: 'READ_BACK_MISMATCH', errorCode: 'STORAGE_READ_FAILED' };
	}
	await deps.dataStore.open();
	return pass();
};

/** ログ保存状態。容量確認（FR-044 の確認処理）を再利用し、上限に達していれば WARN */
export const checkLogStorage = async (
	probe: () => Promise<LogStorageCheckResult>,
): Promise<DiagnosticFinding> => {
	const result = await probe();
	if (!result.available) {
		return { status: 'FAIL', reason: 'CHECK_FAILED', errorCode: 'LOG_PERSIST_FAILED' };
	}
	return result.rotationRequired ? { status: 'WARN', reason: 'LOG_ROTATION_REQUIRED' } : pass();
};
