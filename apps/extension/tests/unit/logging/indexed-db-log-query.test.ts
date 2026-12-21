import 'fake-indexeddb/auto';
import { AppError } from '@/src/errors/app-error';
import { IndexedDbLogQuery } from '@/src/logging/indexed-db-log-query';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import type { LogSearchFilter } from '@/src/logging/log-filter';
import type { LogEntry } from '@/src/schemas/log-entry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

let dbCount = 0;
let db: LogDatabase;
let store: IndexedDbLogStore;
let query: IndexedDbLogQuery;

beforeEach(() => {
	db = createLogDatabase(`test-log-query-${++dbCount}`);
	store = new IndexedDbLogStore(db);
	query = new IndexedDbLogQuery(db);
});

afterEach(async () => {
	vi.restoreAllMocks();
	db.close();
	await db.delete({ disableAutoOpen: false });
});

const writeAll = async (entries: readonly LogEntry[]) => {
	for (const entry of entries) await store.write(entry);
};

const ids = (entries: readonly LogEntry[]) => entries.map((entry) => entry.id);

const searchAll = async (filter: LogSearchFilter) =>
	(await query.search({ filter, offset: 0, limit: 100 })).entries;

describe('IndexedDbLogQuery', () => {
	describe('一覧（FR-037）', () => {
		it('新しい順に返し、sizeBytes などスキーマ外の項目を含めない', async () => {
			await writeAll([logEntry(1), logEntry(3), logEntry(2)]);
			const { entries, hasMore } = await query.search({ filter: {}, offset: 0, limit: 10 });
			expect(ids(entries)).toEqual([uuid(3), uuid(2), uuid(1)]);
			expect(entries[0]).toEqual(logEntry(3));
			expect(hasMore).toBe(false);
		});

		it('offset と limit でページ単位に取得し、次ページの有無を返す', async () => {
			await writeAll([1, 2, 3, 4, 5].map((n) => logEntry(n)));
			const first = await query.search({ filter: {}, offset: 0, limit: 2 });
			const last = await query.search({ filter: {}, offset: 4, limit: 2 });
			expect(ids(first.entries)).toEqual([uuid(5), uuid(4)]);
			expect(first.hasMore).toBe(true);
			expect(ids(last.entries)).toEqual([uuid(1)]);
			expect(last.hasMore).toBe(false);
		});

		it('絞り込み後の結果に対してページ分割する', async () => {
			await writeAll(
				[1, 2, 3, 4, 5, 6].map((n) => logEntry(n, { level: n % 2 === 0 ? 'ERROR' : 'INFO' })),
			);
			const second = await query.search({
				filter: { module: 'protection', result: 'BLOCKED', level: 'ERROR' },
				offset: 1,
				limit: 1,
			});
			expect(ids(second.entries)).toEqual([uuid(4)]);
			expect(second.hasMore).toBe(true);
		});

		it('不正なページ指定は STORAGE_READ_FAILED で拒否する', async () => {
			await expect(query.search({ filter: {}, offset: -1, limit: 10 })).rejects.toMatchObject({
				code: 'STORAGE_READ_FAILED',
			});
			await expect(query.search({ filter: {}, offset: 0, limit: 0 })).rejects.toBeInstanceOf(
				AppError,
			);
		});
	});

	describe('検索・絞り込み（FR-038、AC-056）', () => {
		const entries = [
			logEntry(1, { level: 'DEBUG', category: 'SYSTEM', module: 'background' }),
			logEntry(2, {
				level: 'ERROR',
				category: 'AUTH',
				accountId: 'account-2',
				resourceIds: ['resource-x', 'resource-y'],
				operation: 'PERMANENT_DELETE',
				result: 'FAILURE',
				errorCode: 'AUTH_FAILED',
				module: 'auth',
				message: '追加認証に失敗しました',
			}),
			logEntry(3, { level: 'WARN', traceId: uuid(1002), spanId: uuid(9003) }),
			logEntry(4, { level: 'ERROR', category: 'STORAGE', errorCode: 'STORAGE_READ_FAILED' }),
		];

		beforeEach(async () => {
			await writeAll(entries);
		});

		it.each<[string, LogSearchFilter, number[]]>([
			[
				'日時範囲（境界を含む）',
				{ from: '2026-01-01T00:00:02.000Z', to: '2026-01-01T00:00:03.000Z' },
				[3, 2],
			],
			['開始日時のみ', { from: '2026-01-01T00:00:03.000Z' }, [4, 3]],
			['ログレベル', { level: 'ERROR' }, [4, 2]],
			['ログレベルと日時範囲', { level: 'ERROR', to: '2026-01-01T00:00:03.000Z' }, [2]],
			['ログ分類', { category: 'AUTH' }, [2]],
			['アカウント', { accountId: 'account-2' }, [2]],
			['リソースID（複数値の一部）', { resourceId: 'resource-y' }, [2]],
			['Trace ID（同一 Trace の全ログ）', { traceId: uuid(1002) }, [3, 2]],
			['Span ID', { spanId: uuid(9003) }, [3]],
			['操作種別', { operation: 'PERMANENT_DELETE' }, [2]],
			['実行結果', { result: 'FAILURE' }, [2]],
			['エラーコード', { errorCode: 'STORAGE_READ_FAILED' }, [4]],
			['発生モジュール', { module: 'background' }, [1]],
			['フリーワード', { keyword: '追加認証' }, [2]],
			['複数条件', { level: 'ERROR', category: 'STORAGE' }, [4]],
			['一致なし', { traceId: uuid(1099) }, []],
		])('%s で条件に一致するログだけを返す', async (_label, filter, expected) => {
			expect(ids(await searchAll(filter))).toEqual(expected.map(uuid));
		});

		it('ID 条件の検索結果もページ単位で返す', async () => {
			const page = await query.search({ filter: { traceId: uuid(1002) }, offset: 0, limit: 1 });
			expect(ids(page.entries)).toEqual([uuid(3)]);
			expect(page.hasMore).toBe(true);
		});
	});

	describe('異常系', () => {
		it('読み取りに失敗した場合は STORAGE_READ_FAILED の AppError で reject する', async () => {
			const cause = new Error('IndexedDB is unavailable');
			vi.spyOn(db.logs, 'orderBy').mockImplementation(() => {
				throw cause;
			});
			const error = await query.search({ filter: {}, offset: 0, limit: 10 }).catch((e) => e);
			expect(error).toBeInstanceOf(AppError);
			expect(error).toMatchObject({ code: 'STORAGE_READ_FAILED', cause });
		});

		it('保存済みレコードがスキーマに合わない場合は値を含めずに reject する', async () => {
			await db.logs.add({
				...logEntry(1),
				level: 'SECRET-VALUE' as LogEntry['level'],
				sizeBytes: 10,
			});
			const error = await query.search({ filter: {}, offset: 0, limit: 10 }).catch((e) => e);
			expect(error).toMatchObject({ code: 'STORAGE_READ_FAILED' });
			expect(String(error.cause?.message ?? error.message)).not.toContain('SECRET-VALUE');
		});
	});
});
