import type { BrowserEnvironment } from '@/src/diagnostics/browser-environment';
import { createExtensionPageDiagnostics } from '@/src/diagnostics/create-extension-page-diagnostics';
import { DIAGNOSTIC_ITEM_IDS } from '@/src/diagnostics/diagnostic-result';
import type { DriveAdapterDiagnostics } from '@/src/diagnostics/drive-adapter-diagnostics';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createDataStore } from '@/src/storage/data-store';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	createTestDatabase,
	createTestKeyValueStorage,
	createTestStorageLog,
	protectedResource,
	uuid,
} from '../helpers/storage-test-setup';

const db = createTestDatabase();

const environment: BrowserEnvironment = {
	features: {
		indexedDB: true,
		randomUUID: true,
		getRandomValues: true,
		subtleCrypto: true,
		storageLocal: true,
	},
	chromiumMajorVersion: 131,
	webAuthnSupported: true,
};

const setup = (driveAdapter?: DriveAdapterDiagnostics) => {
	const storage = createTestKeyValueStorage();
	const { storageLog } = createTestStorageLog();
	const dataStore = createDataStore({ db, storageLog });
	const sink = new InMemoryLogSink();
	let id = 0;
	const logger = createLogger({
		module: 'diagnostics',
		sink,
		extensionVersion: '1.0.0',
		now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		generateId: () => uuid(++id),
	});
	const runner = createExtensionPageDiagnostics({
		extensionVersion: '1.0.0',
		environment,
		storage,
		settingsStore: createSettingsStore({ storage, storageLog }),
		dataStore,
		logStore: { count: () => Promise.resolve(10), getLogicalSize: () => Promise.resolve(1024) },
		logger,
		now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		generateId: () => 'probe-token',
		driveAdapter,
	});
	return { runner, sink, dataStore };
};

describe('createExtensionPageDiagnostics', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({
			...DEFAULT_LOCAL_SETTINGS,
			setupStatus: 'COMPLETED',
			extensionState: 'ACTIVE',
			protectionRevision: 1,
		});
	});

	afterEach(async () => {
		await db.table('protectedResources').clear();
	});

	it('要件 FR-024 の全診断対象を診断し、Drive の実画面を使う項目は未接続の UNKNOWN にする', async () => {
		const { runner, dataStore } = setup();
		await dataStore.put('protectedResources', protectedResource());

		const report = await runner.run();

		expect(report.items.map((item) => item.id)).toEqual([...DIAGNOSTIC_ITEM_IDS]);
		const statusOf = Object.fromEntries(report.items.map((item) => [item.id, item.status]));
		expect(statusOf).toEqual({
			EXTENSION_VERSION: 'PASS',
			BROWSER_COMPATIBILITY: 'PASS',
			CONTENT_SCRIPT: 'UNKNOWN',
			SERVICE_WORKER: 'PASS',
			ACCOUNT_IDENTIFICATION: 'UNKNOWN',
			PROTECTION_RULES: 'PASS',
			// テストデータには認証情報を登録していない
			AUTHENTICATOR: 'WARN',
			STORAGE: 'PASS',
			LOG_STORAGE: 'PASS',
			UI_ADAPTER: 'UNKNOWN',
		});
		for (const id of ['CONTENT_SCRIPT', 'ACCOUNT_IDENTIFICATION', 'UI_ADAPTER'] as const) {
			expect(report.items.find((item) => item.id === id)?.reason).toBe('NOT_CONNECTED');
		}
	});

	it('診断で保護対象・設定を変更・削除しない', async () => {
		const { runner, dataStore } = setup();
		const resource = protectedResource();
		await dataStore.put('protectedResources', resource);
		const before = await fakeBrowser.storage.local.get(null);

		await runner.run();

		expect(await dataStore.getAll('protectedResources')).toEqual([resource]);
		expect(await fakeBrowser.storage.local.get(null)).toEqual(before);
	});

	it('Drive Adapter の診断処理を差し替えて接続できる', async () => {
		const driveAdapter: DriveAdapterDiagnostics = {
			checkContentScript: () => Promise.resolve({ status: 'PASS', reason: 'OK' }),
			checkAccountIdentification: () => Promise.resolve({ status: 'WARN', reason: 'CHECK_FAILED' }),
			checkUiAdapter: () => Promise.resolve({ status: 'PASS', reason: 'OK' }),
		};
		const report = await setup(driveAdapter).runner.run();

		expect(report.items.find((item) => item.id === 'CONTENT_SCRIPT')?.status).toBe('PASS');
		expect(report.items.find((item) => item.id === 'ACCOUNT_IDENTIFICATION')?.status).toBe('WARN');
		expect(report.items.find((item) => item.id === 'UI_ADAPTER')?.status).toBe('PASS');
	});

	it('診断の開始・各項目・終了を診断ログとして記録する', async () => {
		const { runner, sink } = setup();
		await runner.run();
		expect(sink.entries.map((entry) => entry.event)).toEqual([
			'diagnostics.started',
			...DIAGNOSTIC_ITEM_IDS.map(() => 'diagnostics.item_completed'),
			'diagnostics.completed',
		]);
	});
});
