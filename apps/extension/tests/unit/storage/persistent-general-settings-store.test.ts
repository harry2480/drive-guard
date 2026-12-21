import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPersistentGeneralSettingsStore } from '@/src/storage/persistent-general-settings-store';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import { createTestKeyValueStorage, createTestStorageLog } from '../helpers/storage-test-setup';

const setup = () =>
	createPersistentGeneralSettingsStore(
		createSettingsStore({
			storage: createTestKeyValueStorage(),
			storageLog: createTestStorageLog().storageLog,
		}),
	);

describe('createPersistentGeneralSettingsStore', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('一般設定を chrome.storage.local に保存し、別のインスタンスからも読み込める', async () => {
		await fakeBrowser.storage.local.set(DEFAULT_LOCAL_SETTINGS);
		await setup().save({ language: 'ja', theme: 'light' });
		expect(await setup().load()).toEqual({ language: 'ja', theme: 'light' });
	});

	it('設定ストアが初期化されていない場合は reject する', async () => {
		await expect(setup().load()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
	});
});
