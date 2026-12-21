import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { type LocalDataMigration, runLocalMigrations } from '@/src/storage/local-schema-migration';
import { STORAGE_EVENTS } from '@/src/storage/storage-log';
import { createTestKeyValueStorage, createTestStorageLog } from '../helpers/storage-test-setup';

const addKey =
	(key: string, value: unknown): LocalDataMigration['migrate'] =>
	(data) => ({ ...data, [key]: value });

const run = (
	storedVersion: number,
	targetVersion: number,
	migrations: readonly LocalDataMigration[],
	storage = createTestKeyValueStorage(),
) => {
	const { sink, storageLog } = createTestStorageLog();
	const result = runLocalMigrations({
		storage,
		storageLog,
		storedVersion,
		targetVersion,
		migrations,
	});
	return { sink, result };
};

describe('runLocalMigrations', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({ schemaVersion: 1, keep: 'value' });
	});

	it('バージョンが最新なら何もしない', async () => {
		const { result, sink } = run(1, 1, []);
		expect(await result).toEqual({ status: 'up-to-date', version: 1 });
		expect(sink.entries).toEqual([]);
	});

	it('移行を1バージョンずつ順に適用し、段階ごとにバージョンを保存する', async () => {
		const versionsSeen: unknown[] = [];
		const migrations: LocalDataMigration[] = [
			// 定義順に依存せず fromVersion の順に適用する
			{ fromVersion: 2, description: 'b を追加', migrate: addKey('b', 2) },
			{
				fromVersion: 1,
				description: 'a を追加',
				migrate: (data) => {
					versionsSeen.push(data.schemaVersion);
					return { ...data, a: 1 };
				},
			},
		];
		const { result } = run(1, 3, migrations);
		expect(await result).toEqual({ status: 'migrated', fromVersion: 1, toVersion: 3 });
		expect(await fakeBrowser.storage.local.get(null)).toEqual({
			schemaVersion: 3,
			keep: 'value',
			a: 1,
			b: 2,
		});
		// 移行関数にはスキーマバージョンを渡さない
		expect(versionsSeen).toEqual([undefined]);
	});

	it('途中の段階で失敗した場合は、完了した段階まで保存し、失敗した段階は書き込まない', async () => {
		const migrations: LocalDataMigration[] = [
			{ fromVersion: 1, description: 'a を追加', migrate: addKey('a', 1) },
			{
				fromVersion: 2,
				description: '失敗する',
				migrate: () => {
					throw new Error('broken');
				},
			},
		];
		const { result, sink } = run(1, 3, migrations);
		expect(await result).toMatchObject({
			status: 'failed',
			fromVersion: 1,
			reachedVersion: 2,
			errorCode: 'MIGRATION_FAILED',
		});
		expect(await fakeBrowser.storage.local.get(null)).toEqual({
			schemaVersion: 2,
			keep: 'value',
			a: 1,
		});
		expect(sink.entries.at(-1)).toMatchObject({
			event: STORAGE_EVENTS.migration,
			result: 'FAILURE',
			context: { fromVersion: 2, toVersion: 3 },
		});
	});

	it('書き込みに失敗した場合は既存データを残して failed を返す', async () => {
		const storage = createTestKeyValueStorage({
			set: () => Promise.reject(new Error('QUOTA_BYTES quota exceeded')),
		});
		const { result, sink } = run(
			1,
			2,
			[{ fromVersion: 1, description: 'a', migrate: addKey('a', 1) }],
			storage,
		);
		expect(await result).toMatchObject({ status: 'failed', errorCode: 'STORAGE_QUOTA_EXCEEDED' });
		expect(await fakeBrowser.storage.local.get(null)).toEqual({ schemaVersion: 1, keep: 'value' });
		expect(sink.entries.at(-1)?.event).toBe(STORAGE_EVENTS.quotaExceeded);
	});

	it.each([
		['移行定義が欠けている', 1, 3, [{ fromVersion: 1, description: 'a', migrate: addKey('a', 1) }]],
		[
			'同じバージョンの移行定義が重複している',
			1,
			2,
			[
				{ fromVersion: 1, description: 'a', migrate: addKey('a', 1) },
				{ fromVersion: 1, description: 'b', migrate: addKey('b', 1) },
			],
		],
		['保存済みのバージョンの方が新しい', 3, 1, []],
	] as const)('%s場合は1件も適用せず failed を返す', async (_label, from, to, migrations) => {
		const { result } = run(from, to, migrations);
		expect(await result).toMatchObject({
			status: 'failed',
			reachedVersion: from,
			errorCode: 'MIGRATION_FAILED',
		});
		expect(await fakeBrowser.storage.local.get(null)).toEqual({ schemaVersion: 1, keep: 'value' });
	});
});
