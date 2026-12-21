import 'fake-indexeddb/auto';
import { AppError } from '@/src/errors/app-error';
import { IndexedDbLogStore, measureLogEntrySize } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import { createLogger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const entry = (n: number, overrides: Partial<LogEntry> = {}): LogEntry => ({
	id: uuid(n),
	schemaVersion: 1,
	timestamp: `2026-01-01T00:00:0${n}.000Z`,
	level: 'INFO',
	category: 'PROTECTION',
	event: 'protection.evaluated',
	message: `ログ${n}`,
	module: 'protection',
	traceId: uuid(100 + n),
	spanId: uuid(200 + n),
	parentSpanId: null,
	operationId: null,
	accountId: 'account-1',
	resourceIds: ['resource-1', 'resource-2'],
	operation: 'TRASH',
	result: 'BLOCKED',
	durationMs: 3,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '1.0.0',
	context: { reason: 'direct' },
	...overrides,
});

let dbCount = 0;
let db: LogDatabase;
let store: IndexedDbLogStore;

beforeEach(() => {
	// テストごとに別名のデータベースを使い、状態を共有しない
	db = createLogDatabase(`test-logs-${++dbCount}`);
	store = new IndexedDbLogStore(db);
});

afterEach(async () => {
	db.close();
	await db.delete({ disableAutoOpen: false });
});

describe('IndexedDbLogStore', () => {
	describe('保存・取得', () => {
		it('保存した LogEntry を id で取得できる（sizeBytes は含まない）', async () => {
			const saved = entry(1);
			await store.write(saved);
			expect(await store.get(saved.id)).toEqual(saved);
		});

		it('存在しない id は undefined を返す', async () => {
			expect(await store.get(uuid(9))).toBeUndefined();
		});

		it('発生日時の昇順・降順・件数指定で一覧を取得できる', async () => {
			await store.write(entry(3));
			await store.write(entry(1));
			await store.write(entry(2));
			expect((await store.list()).map((e) => e.id)).toEqual([uuid(1), uuid(2), uuid(3)]);
			expect((await store.list({ reverse: true, limit: 2 })).map((e) => e.id)).toEqual([
				uuid(3),
				uuid(2),
			]);
		});

		it('Logger の保存先として接続すると、生成したログが永続保存される', async () => {
			let idCount = 0;
			const logger = createLogger({
				module: 'test-module',
				sink: store,
				extensionVersion: '1.0.0',
				now: () => Date.parse('2026-01-01T00:00:00.000Z'),
				generateId: () => uuid(++idCount),
			});
			const logged = await logger.log({
				level: 'WARN',
				category: 'SYSTEM',
				event: 'system.started',
				message: '起動した',
				result: 'SUCCESS',
			});
			expect(await store.get(logged.id)).toEqual(logged);
			expect(await store.count()).toBe(1);
		});
	});

	describe('件数・論理容量', () => {
		it('空のストアは件数 0、論理容量 0', async () => {
			expect(await store.count()).toBe(0);
			expect(await store.getLogicalSize()).toBe(0);
		});

		it('件数と、シリアライズ済み LogEntry の UTF-8 バイト数の合計を返す', async () => {
			const entries = [entry(1), entry(2, { message: '日本語のメッセージ' }), entry(3)];
			for (const e of entries) {
				await store.write(e);
			}
			const expectedSize = entries.reduce(
				(total, e) => total + new TextEncoder().encode(JSON.stringify(e)).byteLength,
				0,
			);
			expect(await store.count()).toBe(3);
			expect(await store.getLogicalSize()).toBe(expectedSize);
		});

		it('同じサイズのレコードが複数あっても重複して数える', async () => {
			await store.write(entry(1));
			await store.write(entry(2));
			expect(await store.getLogicalSize()).toBe(measureLogEntrySize(entry(1)) * 2);
		});

		it('マルチバイト文字は UTF-8 のバイト数で数える', () => {
			const ascii = entry(1, { message: 'a' });
			const multibyte = entry(1, { message: 'あ' });
			expect(measureLogEntrySize(multibyte) - measureLogEntrySize(ascii)).toBe(2);
		});
	});

	describe('検索用インデックス（FR-038）', () => {
		it('各検索条件のインデックスで絞り込める', async () => {
			await store.write(entry(1));
			await store.write(
				entry(2, {
					level: 'ERROR',
					category: 'AUTH',
					module: 'auth',
					accountId: 'account-2',
					resourceIds: ['resource-3'],
					operation: 'PERMANENT_DELETE',
					result: 'FAILURE',
					errorCode: 'AUTH_FAILED',
				}),
			);
			const ids = async (index: string, value: string) =>
				(await db.logs.where(index).equals(value).primaryKeys()).sort();

			expect(await ids('level', 'ERROR')).toEqual([uuid(2)]);
			expect(await ids('category', 'AUTH')).toEqual([uuid(2)]);
			expect(await ids('module', 'protection')).toEqual([uuid(1)]);
			expect(await ids('accountId', 'account-2')).toEqual([uuid(2)]);
			expect(await ids('resourceIds', 'resource-2')).toEqual([uuid(1)]);
			expect(await ids('traceId', uuid(102))).toEqual([uuid(2)]);
			expect(await ids('spanId', uuid(201))).toEqual([uuid(1)]);
			expect(await ids('operation', 'PERMANENT_DELETE')).toEqual([uuid(2)]);
			expect(await ids('result', 'BLOCKED')).toEqual([uuid(1)]);
			expect(await ids('errorCode', 'AUTH_FAILED')).toEqual([uuid(2)]);
			expect(
				await db.logs
					.where('timestamp')
					.between('2026-01-01T00:00:02.000Z', '2026-01-01T00:00:09.000Z')
					.primaryKeys(),
			).toEqual([uuid(2)]);
		});
	});

	describe('失敗の伝搬', () => {
		it('同じ id のログは上書きせず LOG_PERSIST_FAILED で reject する', async () => {
			await store.write(entry(1));
			const error = await store.write(entry(1, { message: '上書き' })).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(AppError);
			expect((error as AppError).code).toBe('LOG_PERSIST_FAILED');
			expect((error as AppError).cause).toBeDefined();
			expect((await store.get(uuid(1)))?.message).toBe('ログ1');
		});

		it('データベースが使えない場合、書き込みは LOG_PERSIST_FAILED で reject する', async () => {
			db.close();
			await expect(store.write(entry(1))).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
		});

		it('データベースが使えない場合、読み取りは STORAGE_READ_FAILED で reject する', async () => {
			db.close();
			await expect(store.count()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
			await expect(store.getLogicalSize()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
		});

		it('スキーマに合わない LogEntry は保存せず LOG_PERSIST_FAILED で reject する', async () => {
			const invalid = { ...entry(1), id: 'not-uuid' } as LogEntry;
			await expect(store.write(invalid)).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect(await store.count()).toBe(0);
		});

		it('保存データがスキーマに合わない場合、STORAGE_READ_FAILED で reject する', async () => {
			await db.logs.add({ ...entry(1), level: 'BROKEN' } as never);
			await expect(store.get(uuid(1))).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
		});
	});
});
