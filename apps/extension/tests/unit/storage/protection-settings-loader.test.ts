import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDataStore } from '@/src/storage/data-store';
import { loadProtectionSettings } from '@/src/storage/protection-settings-loader';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import {
	createTestDatabase,
	createTestKeyValueStorage,
	createTestStorageLog,
	protectedResource,
} from '../helpers/storage-test-setup';

const db = createTestDatabase();

const setup = (storage = createTestKeyValueStorage()) => {
	const { storageLog } = createTestStorageLog();
	return {
		settingsStore: createSettingsStore({ storage, storageLog }),
		dataStore: createDataStore({ db, storageLog }),
	};
};

describe('loadProtectionSettings', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, protectionRevision: 4 });
	});

	afterEach(async () => {
		await db.table('protectedResources').clear();
	});

	it('保護ルールのリビジョンとアカウントの保護対象を返す', async () => {
		const deps = setup();
		const resource = protectedResource();
		await deps.dataStore.put('protectedResources', resource);
		expect(await loadProtectionSettings(deps, 'account-1')).toEqual({
			status: 'loaded',
			revision: 4,
			resources: [resource],
		});
	});

	it('保護対象がない場合は空の一覧を返し、読込不能とは区別する', async () => {
		expect(await loadProtectionSettings(setup(), 'account-1')).toEqual({
			status: 'loaded',
			revision: 4,
			resources: [],
		});
	});

	it('chrome.storage.local を読み込めない場合は読込不能を返す', async () => {
		const deps = setup(
			createTestKeyValueStorage({ get: () => Promise.reject(new Error('io error')) }),
		);
		expect(await loadProtectionSettings(deps, 'account-1')).toEqual({
			status: 'unreadable',
			errorCode: 'STORAGE_READ_FAILED',
		});
	});

	it('設定が未初期化・移行前の場合は読込不能を返す', async () => {
		await fakeBrowser.storage.local.set({ schemaVersion: 99 });
		expect(await loadProtectionSettings(setup(), 'account-1')).toMatchObject({
			status: 'unreadable',
		});
	});

	it('保護対象のデータが壊れている場合は読込不能を返す', async () => {
		await db
			.table('protectedResources')
			.put({ ...protectedResource(), verificationStatus: 'broken' });
		expect(await loadProtectionSettings(setup(), 'account-1')).toEqual({
			status: 'unreadable',
			errorCode: 'STORAGE_READ_FAILED',
		});
	});
});
