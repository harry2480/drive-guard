import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@/src/errors/app-error';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import type { LocalDataMigration } from '@/src/storage/local-schema-migration';
import {
	CURRENT_LOCAL_SCHEMA_VERSION,
	createSettingsStore,
	DEFAULT_LOCAL_SETTINGS,
} from '@/src/storage/settings-store';
import { STORAGE_EVENTS } from '@/src/storage/storage-log';
import { createTestKeyValueStorage, createTestStorageLog } from '../helpers/storage-test-setup';

const setup = (
	options: {
		storage?: KeyValueStorage;
		currentVersion?: number;
		migrations?: readonly LocalDataMigration[];
	} = {},
) => {
	const { sink, storageLog } = createTestStorageLog();
	const store = createSettingsStore({
		storage: options.storage ?? createTestKeyValueStorage(),
		storageLog,
		...(options.currentVersion === undefined ? {} : { currentVersion: options.currentVersion }),
		...(options.migrations === undefined ? {} : { migrations: options.migrations }),
	});
	return { sink, store };
};

const rejectWith = (error: unknown) => () => Promise.reject(error);

describe('createSettingsStore', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	describe('initialize', () => {
		it('初回起動では既定値とスキーマバージョンを chrome.storage.local に保存する', async () => {
			const { store } = setup();
			expect(await store.initialize()).toEqual({ status: 'created' });
			expect(await fakeBrowser.storage.local.get(null)).toEqual(DEFAULT_LOCAL_SETTINGS);
			expect(DEFAULT_LOCAL_SETTINGS.schemaVersion).toBe(CURRENT_LOCAL_SCHEMA_VERSION);
		});

		it('保存済みで最新のバージョンなら既存データを変更しない', async () => {
			await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, protectionRevision: 7 });
			const { store } = setup();
			expect(await store.initialize()).toEqual({
				status: 'up-to-date',
				version: CURRENT_LOCAL_SCHEMA_VERSION,
			});
			expect(await store.loadProtectionRevision()).toBe(7);
		});

		it('古いバージョンのデータを段階的に移行し、既存の値を維持する（AC-078）', async () => {
			await fakeBrowser.storage.local.set({
				schemaVersion: 1,
				language: 'en',
				protectionRevision: 3,
			});
			const migrations: LocalDataMigration[] = [
				{
					fromVersion: 1,
					description: '言語設定を generalSettings にまとめる',
					migrate: ({ language, ...rest }) => ({
						...rest,
						generalSettings: { language, theme: 'system' },
					}),
				},
				{
					fromVersion: 2,
					description: 'セットアップ状態と拡張機能の状態を追加する',
					migrate: (data) => ({ ...data, setupStatus: 'COMPLETED', extensionState: 'ACTIVE' }),
				},
			];
			const { store, sink } = setup({ currentVersion: 3, migrations });

			expect(await store.initialize()).toEqual({
				status: 'migrated',
				fromVersion: 1,
				toVersion: 3,
			});
			expect(await store.load()).toEqual({
				schemaVersion: 3,
				generalSettings: { language: 'en', theme: 'system' },
				protectionRevision: 3,
				setupStatus: 'COMPLETED',
				extensionState: 'ACTIVE',
			});
			// 移行で不要になったキーは削除される
			expect(await fakeBrowser.storage.local.get('language')).toEqual({});
			const migrationLogs = sink.entries.filter((e) => e.event === STORAGE_EVENTS.migration);
			expect(migrationLogs.map((e) => [e.result, e.context.toVersion])).toEqual([
				['SUCCESS', 3],
				['SUCCESS', 2],
				['SUCCESS', 3],
			]);
		});

		it('移行に失敗した場合は既存データを初期化せず failed を返す（AC-079）', async () => {
			const stored = { schemaVersion: 1, language: 'ja', protectionRevision: 5 };
			await fakeBrowser.storage.local.set(stored);
			const { store, sink } = setup({
				currentVersion: 2,
				migrations: [
					{
						fromVersion: 1,
						description: '失敗する移行',
						migrate: () => {
							throw new Error('broken migration');
						},
					},
				],
			});

			const result = await store.initialize();
			expect(result).toMatchObject({
				status: 'failed',
				fromVersion: 1,
				reachedVersion: 1,
				errorCode: 'MIGRATION_FAILED',
			});
			expect(await fakeBrowser.storage.local.get(null)).toEqual(stored);
			expect(
				sink.entries.some((e) => e.event === STORAGE_EVENTS.migration && e.result === 'FAILURE'),
			).toBe(true);
		});

		it('移行に失敗した古いバージョンのデータには読み書きしない', async () => {
			const stored = { ...DEFAULT_LOCAL_SETTINGS, schemaVersion: 1 };
			await fakeBrowser.storage.local.set(stored);
			const { store } = setup({ currentVersion: 2, migrations: [] });

			expect((await store.initialize()).status).toBe('failed');
			await expect(store.saveExtensionState('ACTIVE')).rejects.toMatchObject({
				code: 'STORAGE_READ_FAILED',
			});
			await expect(store.load()).rejects.toBeInstanceOf(AppError);
			expect(await fakeBrowser.storage.local.get(null)).toEqual(stored);
		});

		it('スキーマバージョンが読めないデータは初期化せず整合性エラーにする', async () => {
			await fakeBrowser.storage.local.set({ protectionRevision: 2 });
			const { store, sink } = setup();
			await expect(store.initialize()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
			expect(await fakeBrowser.storage.local.get(null)).toEqual({ protectionRevision: 2 });
			expect(sink.entries.at(-1)).toMatchObject({
				event: STORAGE_EVENTS.integrityError,
				result: 'FAILURE',
				context: { issuePaths: ['(root)'] },
			});
		});

		it('初期化時の読み込みに失敗した場合は reject し、ログに記録する', async () => {
			const { store, sink } = setup({
				storage: createTestKeyValueStorage({ getAll: rejectWith(new Error('io error')) }),
			});
			await expect(store.initialize()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
			expect(sink.entries).toHaveLength(1);
			expect(sink.entries[0]).toMatchObject({
				event: STORAGE_EVENTS.initialize,
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});
	});

	describe('読み書き', () => {
		beforeEach(async () => {
			await fakeBrowser.storage.local.set(DEFAULT_LOCAL_SETTINGS);
		});

		it('基本設定・初期セットアップ状態・拡張機能の状態を保存して読み込める', async () => {
			const { store } = setup();
			await store.saveGeneralSettings({ language: 'en', theme: 'dark' });
			await store.saveSetupStatus('COMPLETED');
			await store.saveExtensionState('ACTIVE');

			expect(await store.loadGeneralSettings()).toEqual({ language: 'en', theme: 'dark' });
			expect(await store.load()).toEqual({
				...DEFAULT_LOCAL_SETTINGS,
				generalSettings: { language: 'en', theme: 'dark' },
				setupStatus: 'COMPLETED',
				extensionState: 'ACTIVE',
			});
		});

		it('保護ルールのリビジョンを1つずつ進める', async () => {
			const { store } = setup();
			expect(await store.incrementProtectionRevision()).toBe(1);
			expect(await store.incrementProtectionRevision()).toBe(2);
			expect(await store.loadProtectionRevision()).toBe(2);
		});

		it('スキーマに合わない値は保存しない', async () => {
			const { store, sink } = setup();
			await expect(
				// @ts-expect-error 不正な値を渡す
				store.saveExtensionState('BROKEN'),
			).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
			expect((await store.load()).extensionState).toBe('SETUP_REQUIRED');
			expect(sink.entries.at(-2)).toMatchObject({
				event: STORAGE_EVENTS.settingsWrite,
				result: 'FAILURE',
			});
		});

		it('保存済みデータが壊れている場合は整合性エラーで reject する', async () => {
			await fakeBrowser.storage.local.set({ generalSettings: { language: 'xx', theme: 'dark' } });
			const { store, sink } = setup();
			await expect(store.loadGeneralSettings()).rejects.toMatchObject({
				code: 'STORAGE_READ_FAILED',
				name: 'StorageIntegrityError',
			});
			expect(sink.entries.at(-1)).toMatchObject({
				event: STORAGE_EVENTS.integrityError,
				context: { issuePaths: ['generalSettings.language'] },
			});
		});

		it('容量不足は STORAGE_QUOTA_EXCEEDED として記録する', async () => {
			const { store, sink } = setup({
				storage: createTestKeyValueStorage({
					set: rejectWith(new Error('QUOTA_BYTES quota exceeded')),
				}),
			});
			await expect(store.saveSetupStatus('COMPLETED')).rejects.toMatchObject({
				code: 'STORAGE_QUOTA_EXCEEDED',
			});
			expect(sink.entries.at(-1)).toMatchObject({
				event: STORAGE_EVENTS.quotaExceeded,
				errorCode: 'STORAGE_QUOTA_EXCEEDED',
			});
		});

		it('読み込み・保存の成功をログに記録し、保存内容の値は記録しない', async () => {
			const { store, sink } = setup();
			await store.saveGeneralSettings({ language: 'en', theme: 'dark' });
			await store.loadGeneralSettings();

			expect(sink.entries.map((e) => [e.event, e.result, e.category])).toEqual([
				[STORAGE_EVENTS.settingsWrite, 'SUCCESS', 'STORAGE'],
				[STORAGE_EVENTS.settingsRead, 'SUCCESS', 'STORAGE'],
			]);
			expect(JSON.stringify(sink.entries)).not.toContain('dark');
		});
	});
});
