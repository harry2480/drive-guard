import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import type { GoogleAccount } from '@/src/schemas/google-account';
import {
	DATA_DATABASE_VERSIONS,
	DATA_TABLE_NAMES,
	type DataDatabaseVersion,
} from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { STORAGE_EVENTS } from '@/src/storage/storage-log';
import {
	createTestDatabase,
	createTestStorageLog,
	protectedResource,
	uuid,
} from '../helpers/storage-test-setup';

const account = (overrides: Partial<GoogleAccount> = {}): GoogleAccount => ({
	id: 'account-1',
	email: 'user@example.com',
	displayName: null,
	firstSeenAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: null,
	identificationStatus: 'identified',
	...overrides,
});

const LATEST = DATA_DATABASE_VERSIONS.at(-1) as DataDatabaseVersion;

const opened: { close(): void }[] = [];

const setup = (options: Parameters<typeof createTestDatabase>[0] = {}) => {
	const db = createTestDatabase(options);
	opened.push(db);
	const { sink, storageLog } = createTestStorageLog();
	return { db, sink, store: createDataStore({ db, storageLog }) };
};

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

describe('createDataStore', () => {
	it('保護対象・アカウント・認証情報などのテーブルを持つデータベースを開く', async () => {
		const { db, store, sink } = setup();
		await store.open();
		expect(db.tables.map((table) => table.name).sort()).toEqual([...DATA_TABLE_NAMES].sort());
		expect(sink.entries[0]).toMatchObject({
			event: STORAGE_EVENTS.initialize,
			result: 'SUCCESS',
			context: { database: 'drive-guard-data-test', version: LATEST.version },
		});
	});

	it('Zod で検証したデータを保存し、読み込める', async () => {
		const { store } = setup();
		const resource = protectedResource();
		await store.put('protectedResources', resource);
		await store.put('googleAccounts', account());

		expect(await store.get('protectedResources', resource.id)).toEqual(resource);
		expect(await store.getAll('googleAccounts')).toEqual([account()]);
		expect(await store.getByIndex('protectedResources', 'accountId', 'account-1')).toEqual([
			resource,
		]);
		expect(await store.getByIndex('protectedResources', 'accountId', 'account-2')).toEqual([]);
	});

	it('スキーマに合わないデータは保存しない', async () => {
		const { db, store, sink } = setup();
		await expect(
			store.put('protectedResources', protectedResource({ resourceType: 'file' })),
		).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
		expect(await db.table('protectedResources').count()).toBe(0);
		expect(sink.entries.at(-1)).toMatchObject({
			event: STORAGE_EVENTS.dataWrite,
			result: 'FAILURE',
			context: { table: 'protectedResources' },
		});
	});

	it('保存済みデータがスキーマに合わない場合は整合性エラーで reject する', async () => {
		const { db, store, sink } = setup();
		await db.table('googleAccounts').put({ ...account(), email: 'not-an-email' });

		await expect(store.getAll('googleAccounts')).rejects.toMatchObject({
			code: 'STORAGE_READ_FAILED',
			name: 'StorageIntegrityError',
		});
		expect(sink.entries.at(-1)).toMatchObject({
			event: STORAGE_EVENTS.integrityError,
			result: 'FAILURE',
			context: { table: 'googleAccounts', issuePaths: ['email'] },
		});
		// 生データ（メールアドレス）はログに残さない
		expect(JSON.stringify(sink.entries)).not.toContain('not-an-email');
	});

	it('データを削除できる', async () => {
		const { store, sink } = setup();
		await store.put('googleAccounts', account());
		await store.delete('googleAccounts', 'account-1');
		expect(await store.get('googleAccounts', 'account-1')).toBeUndefined();
		expect(sink.entries.map((e) => e.event)).toContain(STORAGE_EVENTS.dataDelete);
	});

	it('保護対象の一意キー（accountId・resourceType・resourceId）の重複を保存しない', async () => {
		const { store } = setup();
		await store.put('protectedResources', protectedResource());
		await expect(
			store.put('protectedResources', protectedResource({ id: uuid(1002) })),
		).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
	});

	describe('transaction', () => {
		it('複数テーブルの更新をまとめて確定し、開始と終了をログに記録する', async () => {
			const { store, sink } = setup();
			await store.transaction(['googleAccounts', 'protectedResources'], async (tables) => {
				await tables.googleAccounts.put(account());
				await tables.protectedResources.put(protectedResource());
			});

			expect(await store.getAll('googleAccounts')).toHaveLength(1);
			expect(await store.getAll('protectedResources')).toHaveLength(1);
			const logs = sink.entries.filter((e) => e.event === STORAGE_EVENTS.transaction);
			expect(logs.map((e) => e.result)).toEqual(['STARTED', 'SUCCESS']);
			expect(logs[0]?.context).toEqual({ tables: ['googleAccounts', 'protectedResources'] });
		});

		it('途中で失敗した場合は全ての変更を取り消し、失敗をログに記録する', async () => {
			const { store, sink } = setup();
			await expect(
				store.transaction(['googleAccounts', 'protectedResources'], async (tables) => {
					await tables.googleAccounts.put(account());
					await tables.protectedResources.put(protectedResource({ resourceType: 'file' }));
				}),
			).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });

			expect(await store.getAll('googleAccounts')).toEqual([]);
			const logs = sink.entries.filter((e) => e.event === STORAGE_EVENTS.transaction);
			expect(logs.map((e) => [e.result, e.errorCode])).toEqual([
				['STARTED', null],
				['FAILURE', 'STORAGE_WRITE_FAILED'],
			]);
		});

		it('トランザクション内で読み込んだデータも検証する', async () => {
			const { db, store } = setup();
			await db.table('googleAccounts').put({ ...account(), identificationStatus: 'broken' });
			await expect(
				store.transaction(['googleAccounts'], (tables) => tables.googleAccounts.getAll()),
			).rejects.toMatchObject({ name: 'StorageIntegrityError' });
		});
	});

	describe('スキーマ移行', () => {
		const [v1] = DATA_DATABASE_VERSIONS as [DataDatabaseVersion];
		const NEXT_VERSION = LATEST.version + 1;

		it('最新バージョンのストア定義は全てのテーブルを含む', () => {
			expect(Object.keys(LATEST.stores).sort()).toEqual([...DATA_TABLE_NAMES].sort());
		});

		it('バージョン1のデータを維持したまま認証失敗回数のテーブルを追加する（#42）', async () => {
			const indexedDB = new IDBFactory();
			// バージョン1のデータベースには新しいテーブルがないため、DataStore を介さずに書き込む
			const first = createTestDatabase({ indexedDB, versions: [v1] });
			await first.table('googleAccounts').put(account());
			first.close();

			const second = setup({ indexedDB });
			await second.store.open();
			expect(second.db.verno).toBe(LATEST.version);
			expect(await second.store.getAll('googleAccounts')).toEqual([account()]);
			expect(await second.store.getAll('authFailureStates')).toEqual([]);
		});

		it('既存データを維持したまま次のバージョンに移行する（AC-078）', async () => {
			const indexedDB = new IDBFactory();
			const first = setup({ indexedDB });
			await first.store.put('googleAccounts', account());
			first.db.close();

			const v2: DataDatabaseVersion = {
				version: NEXT_VERSION,
				stores: LATEST.stores,
				upgrade: async (transaction) => {
					await transaction
						.table('googleAccounts')
						.toCollection()
						.modify((record: GoogleAccount) => {
							record.displayName = '移行済み';
						});
				},
			};
			const second = setup({ indexedDB, versions: [...DATA_DATABASE_VERSIONS, v2] });
			await second.store.open();
			expect(second.db.verno).toBe(NEXT_VERSION);
			expect(await second.store.getAll('googleAccounts')).toEqual([
				account({ displayName: '移行済み' }),
			]);
		});

		it('移行に失敗した場合は既存データを初期化せず、失敗をログに記録する（AC-079）', async () => {
			const indexedDB = new IDBFactory();
			const first = setup({ indexedDB });
			await first.store.put('googleAccounts', account());
			first.db.close();

			const failing: DataDatabaseVersion = {
				version: NEXT_VERSION,
				stores: LATEST.stores,
				upgrade: async (transaction) => {
					await transaction.table('googleAccounts').clear();
					throw new Error('broken upgrade');
				},
			};
			const second = setup({ indexedDB, versions: [...DATA_DATABASE_VERSIONS, failing] });
			await expect(second.store.open()).rejects.toMatchObject({ code: 'MIGRATION_FAILED' });
			expect(second.sink.entries.at(-1)).toMatchObject({
				event: STORAGE_EVENTS.migration,
				result: 'FAILURE',
				errorCode: 'MIGRATION_FAILED',
				context: { storageEvent: STORAGE_EVENTS.initialize },
			});
			second.db.close();

			const third = setup({ indexedDB });
			expect(await third.store.getAll('googleAccounts')).toEqual([account()]);
			expect(third.db.verno).toBe(LATEST.version);
		});
	});
});
