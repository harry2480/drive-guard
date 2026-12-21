import 'fake-indexeddb/auto';
import { AppError } from '@/src/errors/app-error';
import { IndexedDbLogStore, measureLogEntrySize } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import type { LogRotationLimits } from '@/src/logging/log-rotation-policy';
import { LogRotator } from '@/src/logging/log-rotator';
import { InMemoryLogSink, type LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { LogCategory, LogLevel } from '@/src/schemas/enums';
import type { LogEntry } from '@/src/schemas/log-entry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-06-01T00:00:00.000Z');

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** n 秒目に発生したログ（n が小さいほど古い） */
const entry = (
	n: number,
	level: LogLevel,
	category: LogCategory = 'PROTECTION',
	timestamp: string = new Date(Date.parse('2026-05-01T00:00:00.000Z') + n * 1000).toISOString(),
): LogEntry => ({
	id: uuid(n),
	schemaVersion: 1,
	timestamp,
	level,
	category,
	event: 'protection.evaluated',
	message: `ログ${n}`,
	module: 'protection',
	traceId: null,
	spanId: null,
	parentSpanId: null,
	operationId: null,
	accountId: null,
	resourceIds: [],
	operation: null,
	result: 'SUCCESS',
	durationMs: null,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '1.0.0',
	context: {},
});

const LARGE = Number.MAX_SAFE_INTEGER;

let dbCount = 0;
let db: LogDatabase;
let store: IndexedDbLogStore;
let rotationLogs: InMemoryLogSink;
let idCount = 0;

const createRotator = (limits: LogRotationLimits, sink: LogSink = rotationLogs) =>
	new LogRotator({
		db,
		store,
		logger: createLogger({
			module: 'logging',
			sink,
			extensionVersion: '1.0.0',
			now: () => NOW,
			generateId: () => uuid(900_000 + ++idCount),
		}),
		now: () => NOW,
		limits,
	});

const writeAll = async (entries: LogEntry[]) => {
	for (const e of entries) {
		await store.write(e);
	}
};

const remainingIds = async () => (await store.list()).map((e) => e.id).sort();

beforeEach(() => {
	db = createLogDatabase(`test-rotation-${++dbCount}`);
	store = new IndexedDbLogStore(db);
	rotationLogs = new InMemoryLogSink();
});

afterEach(async () => {
	db.close();
	await db.delete({ disableAutoOpen: false });
});

describe('LogRotator', () => {
	describe('保持期間（AC-061）', () => {
		it('90日を超えたログを重要度にかかわらず削除する', async () => {
			const old = (n: number, level: LogLevel, category?: LogCategory) =>
				entry(n, level, category, new Date(NOW - 90 * DAY_MS - 1).toISOString());
			await writeAll([
				old(1, 'DEBUG'),
				old(2, 'FATAL'),
				old(3, 'INFO', 'SECURITY'),
				entry(4, 'DEBUG', 'PROTECTION', new Date(NOW - 90 * DAY_MS).toISOString()),
				entry(5, 'INFO'),
			]);

			const result = await createRotator({
				retentionMs: 90 * DAY_MS,
				maxCount: LARGE,
				maxBytes: LARGE,
			}).rotate('SCHEDULED');

			expect(result.expiredCount).toBe(3);
			expect(result.deletedCount).toBe(3);
			expect(result.reasons).toEqual(['RETENTION_EXCEEDED']);
			expect(await remainingIds()).toEqual([uuid(4), uuid(5)]);
		});
	});

	describe('件数上限（AC-062）', () => {
		it('DEBUG→INFO→WARN→ERROR→FATAL・セキュリティ関連の順に古いものから削除する', async () => {
			await writeAll([
				entry(1, 'FATAL'),
				entry(2, 'ERROR'),
				entry(3, 'WARN'),
				entry(4, 'INFO'),
				entry(5, 'DEBUG'),
				entry(6, 'DEBUG'),
				entry(7, 'INFO'),
				entry(8, 'DEBUG', 'SECURITY'),
			]);

			const result = await createRotator({
				retentionMs: 365 * DAY_MS,
				maxCount: 4,
				maxBytes: LARGE,
			}).rotate('SCHEDULED');

			// DEBUG(5,6) → INFO(4,7) の順に4件。セキュリティ関連の DEBUG(8) は残る
			expect(result.reasons).toEqual(['COUNT_LIMIT_EXCEEDED']);
			expect(result.overflowCountByTier).toEqual({
				DEBUG: 2,
				INFO: 2,
				WARN: 0,
				ERROR: 0,
				PROTECTED: 0,
			});
			expect(result.remainingCount).toBe(4);
			expect(await remainingIds()).toEqual([uuid(1), uuid(2), uuid(3), uuid(8)]);
		});

		it('同じ区分の中では古いものから削除する', async () => {
			await writeAll([entry(3, 'WARN'), entry(1, 'WARN'), entry(2, 'WARN')]);

			await createRotator({ retentionMs: 365 * DAY_MS, maxCount: 1, maxBytes: LARGE }).rotate(
				'SCHEDULED',
			);

			expect(await remainingIds()).toEqual([uuid(3)]);
		});

		it('FATAL とセキュリティ関連ログは他の区分がなくなってから古い順に削除する', async () => {
			await writeAll([
				entry(1, 'INFO', 'SECURITY'),
				entry(2, 'FATAL'),
				entry(3, 'ERROR'),
				entry(4, 'WARN', 'SECURITY'),
			]);

			const result = await createRotator({
				retentionMs: 365 * DAY_MS,
				maxCount: 2,
				maxBytes: LARGE,
			}).rotate('SCHEDULED');

			expect(result.overflowCountByTier.ERROR).toBe(1);
			expect(result.overflowCountByTier.PROTECTED).toBe(1);
			expect(await remainingIds()).toEqual([uuid(2), uuid(4)]);
		});

		it('上限以下なら削除しない', async () => {
			await writeAll([entry(1, 'DEBUG'), entry(2, 'DEBUG')]);

			const result = await createRotator({
				retentionMs: 365 * DAY_MS,
				maxCount: 2,
				maxBytes: LARGE,
			}).rotate('STARTUP');

			expect(result.deletedCount).toBe(0);
			expect(result.reasons).toEqual([]);
			expect(await store.count()).toBe(2);
		});
	});

	describe('容量上限（AC-063）', () => {
		it('論理容量が上限以下になるまで削除順序に従って削除する', async () => {
			const entries = [entry(1, 'ERROR'), entry(2, 'DEBUG'), entry(3, 'INFO'), entry(4, 'WARN')];
			await writeAll(entries);
			const sizes = entries.map(measureLogEntrySize);
			const total = sizes.reduce((a, b) => a + b, 0);

			// DEBUG(2) と INFO(3) を消せば収まる上限にする
			const maxBytes = total - (sizes[1] ?? 0) - 1;
			const result = await createRotator({
				retentionMs: 365 * DAY_MS,
				maxCount: LARGE,
				maxBytes,
			}).rotate('NEAR_CAPACITY');

			expect(result.reasons).toEqual(['SIZE_LIMIT_EXCEEDED']);
			expect(await remainingIds()).toEqual([uuid(1), uuid(4)]);
			expect(result.remainingBytes).toBeLessThanOrEqual(maxBytes);
			expect(result.remainingBytes).toBe(await store.getLogicalSize());
		});
	});

	describe('記録', () => {
		it('開始・削除件数・削除理由・結果をログに記録する', async () => {
			const old = new Date(NOW - 91 * DAY_MS).toISOString();
			await writeAll([entry(1, 'INFO', 'SYSTEM', old), entry(2, 'DEBUG'), entry(3, 'INFO')]);

			await createRotator({ retentionMs: 90 * DAY_MS, maxCount: 1, maxBytes: LARGE }).rotate(
				'STARTUP',
			);

			const [started, ended] = rotationLogs.entries;
			expect(started).toMatchObject({
				event: 'log.rotation',
				category: 'LOGGING',
				result: 'STARTED',
				context: { trigger: 'STARTUP' },
			});
			expect(ended).toMatchObject({
				event: 'log.rotation',
				category: 'LOGGING',
				level: 'INFO',
				result: 'SUCCESS',
				traceId: started?.traceId,
				context: {
					trigger: 'STARTUP',
					reasons: ['RETENTION_EXCEEDED', 'COUNT_LIMIT_EXCEEDED'],
					deletedCount: 2,
					expiredCount: 1,
					debugDeletedCount: 1,
					infoDeletedCount: 0,
					remainingCount: 1,
				},
			});
		});

		it('削除に失敗した場合は FAILURE を記録して LOG_ROTATION_FAILED で reject する', async () => {
			await writeAll([entry(1, 'DEBUG')]);
			db.close();

			const rotation = createRotator({
				retentionMs: 365 * DAY_MS,
				maxCount: 0,
				maxBytes: LARGE,
			}).rotate('SCHEDULED');

			await expect(rotation).rejects.toSatisfy(
				(error) => error instanceof AppError && error.code === 'LOG_ROTATION_FAILED',
			);
			expect(rotationLogs.entries.at(-1)).toMatchObject({
				result: 'FAILURE',
				level: 'ERROR',
				errorCode: 'LOG_ROTATION_FAILED',
			});
		});
	});

	it('実行中に再度呼ばれた場合は二重に実行せず同じ結果を返す', async () => {
		await writeAll([entry(1, 'DEBUG'), entry(2, 'DEBUG')]);
		const rotator = createRotator({ retentionMs: 365 * DAY_MS, maxCount: 1, maxBytes: LARGE });

		const [first, second] = await Promise.all([
			rotator.rotate('SCHEDULED'),
			rotator.rotate('NEAR_CAPACITY'),
		]);

		expect(second).toBe(first);
		expect(rotationLogs.entries.filter((e) => e.result === 'STARTED')).toHaveLength(1);
		expect(await rotator.rotate('SCHEDULED')).not.toBe(first);
	});
});
