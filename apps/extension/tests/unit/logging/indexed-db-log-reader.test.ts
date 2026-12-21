import 'fake-indexeddb/auto';
import { AppError } from '@/src/errors/app-error';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createIndexedDbLogBatchReader } from '@/src/logging/indexed-db-log-reader';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import type { LogEntry } from '@/src/schemas/log-entry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logEntry, uuid } from './log-export-fixtures';

let dbCount = 0;
let db: LogDatabase;
let store: IndexedDbLogStore;

beforeEach(() => {
	db = createLogDatabase(`test-log-reader-${++dbCount}`);
	store = new IndexedDbLogStore(db);
});

afterEach(async () => {
	vi.restoreAllMocks();
	db.close();
	await db.delete({ disableAutoOpen: false });
});

const collect = async (batchSize: number): Promise<LogEntry[][]> => {
	const batches: LogEntry[][] = [];
	for await (const batch of createIndexedDbLogBatchReader(db)(batchSize)) {
		batches.push([...batch]);
	}
	return batches;
};

describe('createIndexedDbLogBatchReader', () => {
	it('発生日時の昇順でバッチサイズずつ読み出す', async () => {
		for (const n of [3, 1, 5, 2, 4]) {
			await store.write(logEntry(n));
		}
		const batches = await collect(2);
		expect(batches.map((batch) => batch.length)).toEqual([2, 2, 1]);
		expect(batches.flat().map((entry) => entry.message)).toEqual([
			'ログ1',
			'ログ2',
			'ログ3',
			'ログ4',
			'ログ5',
		]);
	});

	it('sizeBytes を含まない LogEntry を返す', async () => {
		await store.write(logEntry(1));
		const [batch] = await collect(10);
		expect(batch).toEqual([logEntry(1)]);
	});

	it('同じ発生日時のログがバッチをまたいでも重複・欠落しない', async () => {
		const timestamp = '2026-01-01T00:00:00.000Z';
		for (let n = 1; n <= 7; n++) {
			await store.write(logEntry(n, { timestamp }));
		}
		await store.write(logEntry(8));
		const ids = (await collect(3)).flat().map((entry) => entry.id);
		expect(ids).toHaveLength(8);
		expect(new Set(ids).size).toBe(8);
		expect(ids.at(-1)).toBe(uuid(8));
	});

	it('件数がバッチサイズの倍数でも正しく終了する', async () => {
		for (let n = 1; n <= 4; n++) {
			await store.write(logEntry(n));
		}
		const batches = await collect(2);
		expect(batches.map((batch) => batch.length)).toEqual([2, 2]);
	});

	it('ログが無い場合は何も返さない', async () => {
		expect(await collect(10)).toEqual([]);
	});

	it('2回目以降のバッチは orderBy からの全件走査でなくキーセットで続きを読む', async () => {
		for (let n = 1; n <= 5; n++) {
			await store.write(logEntry(n));
		}
		const orderBySpy = vi.spyOn(db.logs, 'orderBy');
		await collect(2);
		// 最初のバッチだけ orderBy を使い、以降はキーセットで続きを読む
		expect(orderBySpy).toHaveBeenCalledTimes(1);
	});

	it('読み出し中に古いログが削除されても残りを読み飛ばさない', async () => {
		for (let n = 1; n <= 6; n++) {
			await store.write(logEntry(n));
		}
		const read: string[] = [];
		for await (const batch of createIndexedDbLogBatchReader(db)(2)) {
			read.push(...batch.map((entry) => entry.message));
			if (read.length === 2) {
				// ローテーションで最古のログが削除された状況を再現する
				await db.logs.bulkDelete([uuid(1), uuid(2)]);
			}
		}
		expect(read).toEqual(['ログ1', 'ログ2', 'ログ3', 'ログ4', 'ログ5', 'ログ6']);
	});

	it('不正な保存データは STORAGE_READ_FAILED で reject する（Fail Closed）', async () => {
		await db.logs.add({ ...logEntry(1), level: 'BROKEN' } as unknown as LogEntry & {
			sizeBytes: number;
		});
		await expect(collect(10)).rejects.toMatchObject({
			name: 'AppError',
			code: 'STORAGE_READ_FAILED',
		});
	});

	it('読み出しに失敗した場合は STORAGE_READ_FAILED で reject する', async () => {
		db.close();
		const error = await collect(10).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(AppError);
		expect((error as AppError).code).toBe('STORAGE_READ_FAILED');
	});

	it.each([0, -1, 1.5])('不正なバッチサイズ %s は拒否する', (batchSize) => {
		expect(() => createIndexedDbLogBatchReader(db)(batchSize)).toThrow(AppError);
	});
});
