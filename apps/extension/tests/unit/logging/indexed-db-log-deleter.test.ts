import 'fake-indexeddb/auto';
import { AppError } from '@/src/errors/app-error';
import { createIndexedDbLogRangeDeleter } from '@/src/logging/indexed-db-log-deleter';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { logEntry } from '../helpers/log-entry-fixture';

const at = (n: number) => new Date(Date.parse('2026-05-01T00:00:00.000Z') + n * 1000).toISOString();

let db: LogDatabase;
let store: IndexedDbLogStore;

beforeEach(async () => {
	db = createLogDatabase(`log-deleter-test-${crypto.randomUUID()}`);
	store = new IndexedDbLogStore(db);
	for (const n of [1, 2, 3, 4, 5]) {
		await store.write(logEntry(n, { timestamp: at(n) }));
	}
});

afterEach(async () => {
	await db.delete();
});

const remainingTimestamps = async () => (await store.list()).map((entry) => entry.timestamp).sort();

describe('createIndexedDbLogRangeDeleter', () => {
	it('期間内（境界を含む）のログだけを削除し、削除件数を返す', async () => {
		const deleteInRange = createIndexedDbLogRangeDeleter(db);
		await expect(deleteInRange({ from: at(2), to: at(4) })).resolves.toBe(3);
		expect(await remainingTimestamps()).toEqual([at(1), at(5)]);
	});

	it('null の側は制限しない', async () => {
		const deleteInRange = createIndexedDbLogRangeDeleter(db);
		await expect(deleteInRange({ from: null, to: at(2) })).resolves.toBe(2);
		await expect(deleteInRange({ from: at(5), to: null })).resolves.toBe(1);
		expect(await remainingTimestamps()).toEqual([at(3), at(4)]);
	});

	it('両方 null の場合はすべて削除する', async () => {
		const deleteInRange = createIndexedDbLogRangeDeleter(db);
		await expect(deleteInRange({ from: null, to: null })).resolves.toBe(5);
		expect(await store.count()).toBe(0);
	});

	it('開始が終了より後の場合は何も削除しない', async () => {
		const deleteInRange = createIndexedDbLogRangeDeleter(db);
		await expect(deleteInRange({ from: at(4), to: at(2) })).resolves.toBe(0);
		expect(await store.count()).toBe(5);
	});

	it('削除に失敗した場合は STORAGE_WRITE_FAILED で reject する', async () => {
		const deleteInRange = createIndexedDbLogRangeDeleter(db);
		db.close();
		const error = await deleteInRange({ from: null, to: null }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(AppError);
		expect(error).toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
	});
});
