import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@/src/errors/app-error';
import {
	createSetupProgressStore,
	SETUP_PROGRESS_KEY,
	type SetupProgress,
} from '@/src/storage/setup-progress-store';
import { createTestKeyValueStorage } from '../helpers/storage-test-setup';

const PROGRESS: SetupProgress = {
	completedSteps: ['OVERVIEW', 'UNSUPPORTED_PATHS'],
	interrupted: true,
	updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('createSetupProgressStore', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('未保存なら null を返し、保存した進み具合を読み戻せる', async () => {
		const store = createSetupProgressStore(createTestKeyValueStorage());
		expect(await store.load()).toBeNull();
		await store.save(PROGRESS);
		expect(await store.load()).toEqual(PROGRESS);
		expect((await fakeBrowser.storage.local.get(SETUP_PROGRESS_KEY))[SETUP_PROGRESS_KEY]).toEqual(
			PROGRESS,
		);
	});

	it('保存されている値が不正な場合は STORAGE_READ_FAILED で reject する', async () => {
		await fakeBrowser.storage.local.set({
			[SETUP_PROGRESS_KEY]: { ...PROGRESS, completedSteps: ['UNKNOWN_STEP'] },
		});
		const store = createSetupProgressStore(createTestKeyValueStorage());
		await expect(store.load()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
	});

	it('不正な値は保存しない', async () => {
		const store = createSetupProgressStore(createTestKeyValueStorage());
		await expect(
			store.save({ ...PROGRESS, extra: true } as unknown as SetupProgress),
		).rejects.toBeInstanceOf(AppError);
		expect(await store.load()).toBeNull();
	});
});
