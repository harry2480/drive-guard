import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { DEFAULT_GENERAL_SETTINGS } from '@/src/types/general-settings';
import { describe, expect, it } from 'vitest';

describe('createInMemoryGeneralSettingsStore', () => {
	it('初期値を指定しなければ既定の設定を返す', async () => {
		const store = createInMemoryGeneralSettingsStore();
		expect(await store.load()).toEqual(DEFAULT_GENERAL_SETTINGS);
	});

	it('保存した設定を読み出せ、返した値を書き換えても保存内容は変わらない', async () => {
		const store = createInMemoryGeneralSettingsStore();
		await store.save({ language: 'en', theme: 'dark' });
		const loaded = await store.load();
		expect(loaded).toEqual({ language: 'en', theme: 'dark' });
		loaded.language = 'ja';
		expect(await store.load()).toEqual({ language: 'en', theme: 'dark' });
	});
});
