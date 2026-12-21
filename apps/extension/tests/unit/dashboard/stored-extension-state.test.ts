import { loadStoredExtensionState } from '@/src/dashboard/stored-extension-state';
import { AppError } from '@/src/errors/app-error';
import { createChromeLocalStorage } from '@/src/storage/key-value-storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

beforeEach(() => {
	fakeBrowser.reset();
});

describe('loadStoredExtensionState', () => {
	it('chrome.storage.local に保存された状態を読み込む', async () => {
		await fakeBrowser.storage.local.set({ extensionState: 'DEGRADED' });
		await expect(loadStoredExtensionState(createChromeLocalStorage())).resolves.toBe('DEGRADED');
	});

	it('未保存・不正な値は ACTIVE とみなさず STORAGE_READ_FAILED で reject する', async () => {
		const storage = createChromeLocalStorage();
		await expect(loadStoredExtensionState(storage)).rejects.toMatchObject({
			code: 'STORAGE_READ_FAILED',
		});
		await fakeBrowser.storage.local.set({ extensionState: 'ON' });
		await expect(loadStoredExtensionState(storage)).rejects.toBeInstanceOf(AppError);
	});
});
