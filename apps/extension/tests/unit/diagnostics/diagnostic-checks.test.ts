import type { BrowserEnvironment } from '@/src/diagnostics/browser-environment';
import {
	checkAuthenticators,
	checkBrowserCompatibility,
	checkExtensionVersion,
	checkLogStorage,
	checkProtectionRules,
	checkServiceWorker,
	checkStorage,
	STORAGE_PROBE_KEY,
} from '@/src/diagnostics/diagnostic-checks';
import { AppError } from '@/src/errors/app-error';
import type { AuthCredential } from '@/src/schemas/auth-credential';
import type { ExtensionState } from '@/src/schemas/local-settings';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import type { DataStore } from '@/src/storage/data-store';
import { DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestKeyValueStorage, protectedResource, uuid } from '../helpers/storage-test-setup';

const environment = (overrides: Partial<BrowserEnvironment> = {}): BrowserEnvironment => ({
	features: {
		indexedDB: true,
		randomUUID: true,
		getRandomValues: true,
		subtleCrypto: true,
		storageLocal: true,
	},
	chromiumMajorVersion: 131,
	webAuthnSupported: true,
	...overrides,
});

const passwordCredential: AuthCredential = {
	id: uuid(1),
	type: 'password',
	createdAt: '2026-01-01T00:00:00.000Z',
	lastUsedAt: null,
	credentialId: null,
	publicKey: null,
	rpId: null,
	passwordHash: 'test-hash',
	hashParameters: {},
};

const webAuthnCredential: AuthCredential = {
	id: uuid(2),
	type: 'webauthn',
	createdAt: '2026-01-01T00:00:00.000Z',
	lastUsedAt: null,
	credentialId: 'test-credential',
	publicKey: new ArrayBuffer(8),
	rpId: 'test-extension-id',
	passwordHash: null,
	hashParameters: null,
};

/** テーブルごとに固定のレコードを返す読み取り専用のデータストア */
const fakeDataStore = (tables: {
	protectedResources?: ProtectedResource[];
	authCredentials?: AuthCredential[];
}): Pick<DataStore, 'getAll'> => ({
	getAll: vi.fn((name: string) =>
		Promise.resolve(tables[name as keyof typeof tables] ?? []),
	) as unknown as DataStore['getAll'],
});

describe('checkExtensionVersion', () => {
	it('manifest のバージョン形式なら PASS とし、バージョンを補足情報にする', async () => {
		expect(await checkExtensionVersion('1.2.3')).toEqual({
			status: 'PASS',
			reason: 'OK',
			detail: '1.2.3',
		});
	});

	it('形式が不正なら FAIL', async () => {
		expect(await checkExtensionVersion('')).toMatchObject({
			status: 'FAIL',
			reason: 'INVALID_VERSION',
		});
		expect(await checkExtensionVersion('1.2.3-beta')).toMatchObject({ status: 'FAIL' });
	});
});

describe('checkBrowserCompatibility', () => {
	it('必要な API があり Chromium 系なら PASS', async () => {
		expect(await checkBrowserCompatibility(environment())).toEqual({
			status: 'PASS',
			reason: 'OK',
			detail: 'Chromium 131',
		});
	});

	it('必要な API が欠けていれば FAIL とし、欠けている API を示す', async () => {
		const result = await checkBrowserCompatibility(
			environment({
				features: { ...environment().features, indexedDB: false, subtleCrypto: false },
			}),
		);
		expect(result).toMatchObject({
			status: 'FAIL',
			reason: 'MISSING_FEATURES',
			detail: 'indexedDB, subtleCrypto',
			errorCode: 'UI_INCOMPATIBLE',
		});
	});

	it('Chromium 系と判別できなければ WARN', async () => {
		expect(
			await checkBrowserCompatibility(environment({ chromiumMajorVersion: null })),
		).toMatchObject({ status: 'WARN', reason: 'UNSUPPORTED_BROWSER' });
	});
});

describe('checkServiceWorker', () => {
	it.each<[ExtensionState, string, string]>([
		['ACTIVE', 'PASS', 'OK'],
		['SETUP_REQUIRED', 'WARN', 'SETUP_REQUIRED'],
		['INITIALIZING', 'WARN', 'STATE_INITIALIZING'],
		['DEGRADED', 'WARN', 'STATE_DEGRADED'],
		['ERROR', 'FAIL', 'STATE_ERROR'],
	])('Service Worker が保存した状態 %s を %s とする', async (state, status, reason) => {
		const settingsStore = {
			load: () => Promise.resolve({ ...DEFAULT_LOCAL_SETTINGS, extensionState: state }),
		};
		expect(await checkServiceWorker(settingsStore)).toMatchObject({ status, reason });
	});

	it('状態を読み込めなければ例外を投げる（診断処理で FAIL になる）', async () => {
		const settingsStore = {
			load: () => Promise.reject(new AppError('STORAGE_READ_FAILED', 'read failed')),
		};
		await expect(checkServiceWorker(settingsStore)).rejects.toThrow(AppError);
	});
});

describe('checkProtectionRules', () => {
	const settingsStore = (revision: number) => ({
		loadProtectionRevision: () => Promise.resolve(revision),
	});

	it('保護対象とリビジョンが整合していれば PASS', async () => {
		const result = await checkProtectionRules({
			settingsStore: settingsStore(2),
			dataStore: fakeDataStore({ protectedResources: [protectedResource()] }),
		});
		expect(result).toEqual({ status: 'PASS', reason: 'OK', detail: 'revision 2, 1 rules' });
	});

	it('保護対象がなければリビジョン 0 でも PASS', async () => {
		const result = await checkProtectionRules({
			settingsStore: settingsStore(0),
			dataStore: fakeDataStore({}),
		});
		expect(result.status).toBe('PASS');
	});

	it('同じ対象の保護設定が重複していれば FAIL', async () => {
		const result = await checkProtectionRules({
			settingsStore: settingsStore(3),
			dataStore: fakeDataStore({
				protectedResources: [protectedResource(), protectedResource({ id: uuid(2002) })],
			}),
		});
		expect(result).toMatchObject({
			status: 'FAIL',
			reason: 'DUPLICATE_RULES',
			errorCode: 'PROTECTION_UNKNOWN',
		});
	});

	it('保護対象があるのにリビジョンが進んでいなければ WARN', async () => {
		const result = await checkProtectionRules({
			settingsStore: settingsStore(0),
			dataStore: fakeDataStore({ protectedResources: [protectedResource()] }),
		});
		expect(result).toMatchObject({ status: 'WARN', reason: 'REVISION_INCONSISTENT' });
	});
});

describe('checkAuthenticators', () => {
	it('認証情報が登録されていれば PASS とし、種類ごとの件数だけを示す', async () => {
		const result = await checkAuthenticators({
			dataStore: fakeDataStore({ authCredentials: [passwordCredential, webAuthnCredential] }),
			webAuthnSupported: true,
		});
		expect(result).toEqual({ status: 'PASS', reason: 'OK', detail: 'password 1, webauthn 1' });
		expect(JSON.stringify(result)).not.toContain('test-hash');
	});

	it('認証情報が未登録なら WARN', async () => {
		const result = await checkAuthenticators({
			dataStore: fakeDataStore({}),
			webAuthnSupported: true,
		});
		expect(result).toMatchObject({ status: 'WARN', reason: 'NO_CREDENTIAL' });
	});

	it('WebAuthn を使えない環境では、パスワードがあれば WARN、なければ FAIL', async () => {
		expect(
			await checkAuthenticators({
				dataStore: fakeDataStore({ authCredentials: [passwordCredential, webAuthnCredential] }),
				webAuthnSupported: false,
			}),
		).toMatchObject({ status: 'WARN', reason: 'WEBAUTHN_UNAVAILABLE' });
		expect(
			await checkAuthenticators({
				dataStore: fakeDataStore({ authCredentials: [webAuthnCredential] }),
				webAuthnSupported: false,
			}),
		).toMatchObject({
			status: 'FAIL',
			reason: 'WEBAUTHN_UNAVAILABLE',
			errorCode: 'AUTHENTICATOR_UNAVAILABLE',
		});
	});
});

describe('checkStorage', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('確認用の値を書き込んで読み戻し、削除してから PASS を返す', async () => {
		await fakeBrowser.storage.local.set(DEFAULT_LOCAL_SETTINGS);
		const open = vi.fn(() => Promise.resolve());
		const result = await checkStorage({
			storage: createTestKeyValueStorage(),
			dataStore: { open },
			generateId: () => 'probe-token',
		});
		expect(result).toEqual({ status: 'PASS', reason: 'OK', detail: null });
		expect(open).toHaveBeenCalledOnce();
		// 確認用のキーは残さず、既存の設定は変更しない
		expect(await fakeBrowser.storage.local.get(null)).toEqual(DEFAULT_LOCAL_SETTINGS);
	});

	it('読み戻した値が一致しなければ FAIL', async () => {
		const storage = createTestKeyValueStorage({
			get: () => Promise.resolve({ [STORAGE_PROBE_KEY]: 'other' }),
		});
		const result = await checkStorage({
			storage,
			dataStore: { open: () => Promise.resolve() },
			generateId: () => 'probe-token',
		});
		expect(result).toMatchObject({ status: 'FAIL', reason: 'READ_BACK_MISMATCH' });
		expect(await fakeBrowser.storage.local.get(null)).toEqual({});
	});

	it('読み込みに失敗しても確認用の値を削除し、例外を投げる', async () => {
		const storage = createTestKeyValueStorage({
			get: () => Promise.reject(new AppError('STORAGE_READ_FAILED', 'read failed')),
		});
		await expect(
			checkStorage({
				storage,
				dataStore: { open: () => Promise.resolve() },
				generateId: () => 'probe-token',
			}),
		).rejects.toThrow('read failed');
		expect(await fakeBrowser.storage.local.get(null)).toEqual({});
	});
});

describe('checkLogStorage', () => {
	it('ログを保存できれば PASS、上限に達していれば WARN', async () => {
		expect(
			await checkLogStorage(() => Promise.resolve({ available: true, rotationRequired: false })),
		).toMatchObject({ status: 'PASS' });
		expect(
			await checkLogStorage(() => Promise.resolve({ available: true, rotationRequired: true })),
		).toMatchObject({ status: 'WARN', reason: 'LOG_ROTATION_REQUIRED' });
	});

	it('利用できなければ FAIL', async () => {
		expect(
			await checkLogStorage(() => Promise.resolve({ available: false, rotationRequired: false })),
		).toMatchObject({ status: 'FAIL', errorCode: 'LOG_PERSIST_FAILED' });
	});
});
