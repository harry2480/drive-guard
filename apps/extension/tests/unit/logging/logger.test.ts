import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink, type LogSink } from '@/src/logging/log-sink';
import {
	createLogger,
	LOG_ENTRY_SCHEMA_VERSION,
	type LoggerDependencies,
	MAX_LOG_MESSAGE_LENGTH,
} from '@/src/logging/logger';
import { REDACTED } from '@/src/logging/sanitize';
import { LOG_LEVELS } from '@/src/schemas/enums';
import { LogEntrySchema } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** 時刻と UUID を固定したテスト用の依存を作る */
const setup = (overrides: Partial<LoggerDependencies> = {}) => {
	let idCount = 0;
	const clock = { current: T0 };
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'test-module',
		sink,
		extensionVersion: '1.2.3',
		now: () => clock.current,
		generateId: () => uuid(++idCount),
		...overrides,
	});
	return { logger, sink, clock };
};

describe('createLogger', () => {
	describe('log', () => {
		it('指定したレベル・分類・イベント名・結果種別で LogEntry を生成し、保存する', async () => {
			const { logger, sink } = setup();
			const entry = await logger.log({
				level: 'INFO',
				category: 'PROTECTION',
				event: 'protection.evaluated',
				message: '保護判定を行った',
				result: 'BLOCKED',
				operation: 'TRASH',
				resourceIds: ['resource-1'],
			});
			expect(entry).toEqual({
				id: uuid(1),
				schemaVersion: LOG_ENTRY_SCHEMA_VERSION,
				timestamp: '2026-01-01T00:00:00.000Z',
				level: 'INFO',
				category: 'PROTECTION',
				event: 'protection.evaluated',
				message: '保護判定を行った',
				module: 'test-module',
				traceId: null,
				spanId: null,
				parentSpanId: null,
				operationId: null,
				accountId: null,
				resourceIds: ['resource-1'],
				operation: 'TRASH',
				result: 'BLOCKED',
				durationMs: null,
				errorCode: null,
				errorMessage: null,
				stackTrace: null,
				extensionVersion: '1.2.3',
				context: {},
			});
			expect(sink.entries).toEqual([entry]);
			expect(LogEntrySchema.safeParse(entry).success).toBe(true);
		});

		it('タイムスタンプは UTC（末尾 Z）の ISO 8601 で、extensionVersion を付与する', async () => {
			const { logger } = setup({ now: () => Date.parse('2026-06-01T09:30:00+09:00') });
			const entry = await logger.log({
				level: 'DEBUG',
				category: 'SYSTEM',
				event: 'system.started',
				message: '起動',
				result: 'SUCCESS',
			});
			expect(entry.timestamp).toBe('2026-06-01T00:30:00.000Z');
			expect(entry.extensionVersion).toBe('1.2.3');
		});

		it('メッセージ・コンテキストを保存前にサニタイズする', async () => {
			const { logger } = setup();
			const entry = await logger.log({
				level: 'WARN',
				category: 'AUTH',
				event: 'auth.failed',
				message: 'Authorization: Bearer dummy-token-value',
				result: 'FAILURE',
				context: {
					password: 'dummy-password',
					requestUrl: 'https://example.test/?access_token=dummy',
					attempt: 2,
				},
			});
			expect(entry.message).toBe(`Authorization: ${REDACTED}`);
			expect(entry.context).toEqual({
				requestUrl: `https://example.test/?access_token=${REDACTED}`,
				attempt: 2,
			});
		});

		it('長いメッセージは上限で切り詰める', async () => {
			const { logger } = setup();
			const entry = await logger.log({
				level: 'INFO',
				category: 'SYSTEM',
				event: 'system.note',
				message: 'あ'.repeat(MAX_LOG_MESSAGE_LENGTH + 100),
				result: 'SKIPPED',
			});
			expect(entry.message.startsWith('あ'.repeat(MAX_LOG_MESSAGE_LENGTH))).toBe(true);
			expect(entry.message.length).toBeLessThan(MAX_LOG_MESSAGE_LENGTH + 100);
		});

		it('error を正規化し、エラーコード・サニタイズしたメッセージとスタックを記録する', async () => {
			const { logger } = setup();
			const error = new AppError('STORAGE_WRITE_FAILED', 'write failed token=dummy-secret');
			const entry = await logger.log({
				level: 'ERROR',
				category: 'STORAGE',
				event: 'storage.write',
				message: '保存に失敗した',
				result: 'FAILURE',
				error,
			});
			expect(entry.errorCode).toBe('STORAGE_WRITE_FAILED');
			expect(entry.errorMessage).toBe(`AppError: write failed token=${REDACTED}`);
			expect(entry.stackTrace).not.toBeNull();
			expect(entry.stackTrace).not.toContain('dummy-secret');
		});

		it('コードを持たない error には指定した errorCode を使い、未指定なら UNKNOWN_ERROR にする', async () => {
			const { logger } = setup();
			const withCode = await logger.log({
				level: 'ERROR',
				category: 'STORAGE',
				event: 'storage.read',
				message: '読み込みに失敗した',
				result: 'FAILURE',
				error: new Error('boom'),
				errorCode: 'STORAGE_READ_FAILED',
			});
			const withoutCode = await logger.log({
				level: 'ERROR',
				category: 'ERROR',
				event: 'error.unhandled',
				message: '未処理の例外',
				result: 'FAILURE',
				error: { secret: 'dummy' },
			});
			expect(withCode.errorCode).toBe('STORAGE_READ_FAILED');
			expect(withoutCode.errorCode).toBe('UNKNOWN_ERROR');
			expect(withoutCode.errorMessage).toBe('Non-error value thrown: object');
		});

		it('すべてのログレベルを記録する（表示フィルターで記録を止めない）', async () => {
			const { logger, sink } = setup();
			for (const level of LOG_LEVELS) {
				await logger.log({
					level,
					category: 'LOGGING',
					event: 'logging.level',
					message: level,
					result: 'UNKNOWN',
				});
			}
			expect(sink.entries.map((entry) => entry.level)).toEqual([...LOG_LEVELS]);
		});

		it('スキーマ検証に失敗した LogEntry は保存せず、LOG_PERSIST_FAILED で reject する', async () => {
			const { logger, sink } = setup();
			const promise = logger.log({
				level: 'INFO',
				category: 'SYSTEM',
				event: '',
				message: '不正なイベント名',
				result: 'SUCCESS',
			});
			await expect(promise).rejects.toMatchObject({
				code: 'LOG_PERSIST_FAILED',
				message: 'Invalid log entry: event',
			});
			expect(sink.entries).toHaveLength(0);
		});

		it('extensionVersion が空の場合も保存しない', async () => {
			const { logger, sink } = setup({ extensionVersion: '' });
			await expect(
				logger.log({
					level: 'INFO',
					category: 'SYSTEM',
					event: 'system.started',
					message: '起動',
					result: 'STARTED',
				}),
			).rejects.toBeInstanceOf(AppError);
			expect(sink.entries).toHaveLength(0);
		});

		it('エラーを伴う処理を SUCCESS として記録しようとすると reject する', async () => {
			const { logger, sink } = setup();
			await expect(
				logger.log({
					level: 'INFO',
					category: 'OPERATION',
					event: 'operation.executed',
					message: '実行',
					result: 'SUCCESS',
					error: new Error('failed'),
				}),
			).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
			expect(sink.entries).toHaveLength(0);
		});

		it('保存先の失敗は握りつぶさずに reject する', async () => {
			const failingSink: LogSink = { write: () => Promise.reject(new Error('quota')) };
			const { logger } = setup({ sink: failingSink });
			await expect(
				logger.log({
					level: 'INFO',
					category: 'SYSTEM',
					event: 'system.started',
					message: '起動',
					result: 'STARTED',
				}),
			).rejects.toThrow('quota');
		});
	});

	describe('Trace/Span', () => {
		it('startTrace は crypto.randomUUID 由来の新しい Trace ID を発行する', () => {
			const { logger } = setup({ generateId: () => crypto.randomUUID() });
			const first = logger.startTrace();
			const second = logger.startTrace();
			expect(first.traceId).not.toBe(second.traceId);
			expect(first.parentSpanId).toBeNull();
		});

		it('Span の開始で STARTED、終了で指定した結果種別と durationMs を記録する', async () => {
			const { logger, sink, clock } = setup();
			const span = await logger.startSpan({
				level: 'INFO',
				category: 'OPERATION',
				event: 'operation.trash',
				message: '削除操作を開始',
				operation: 'TRASH',
				operationId: uuid(100),
				resourceIds: ['resource-1'],
			});
			clock.current = T0 + 250;
			const ended = await span.end({ result: 'BLOCKED', level: 'WARN', message: '遮断した' });

			const [started] = sink.entries;
			expect(started).toMatchObject({
				result: 'STARTED',
				traceId: span.context.traceId,
				spanId: span.context.spanId,
				parentSpanId: null,
				durationMs: null,
			});
			expect(ended).toMatchObject({
				level: 'WARN',
				category: 'OPERATION',
				event: 'operation.trash',
				message: '遮断した',
				result: 'BLOCKED',
				operation: 'TRASH',
				operationId: uuid(100),
				resourceIds: ['resource-1'],
				traceId: span.context.traceId,
				spanId: span.context.spanId,
				durationMs: 250,
				timestamp: '2026-01-01T00:00:00.250Z',
			});
			expect(sink.entries).toHaveLength(2);
		});

		it('親を指定した Span は Trace ID を引き継ぎ、親の Span ID を親 Span ID に記録する', async () => {
			const { logger, sink } = setup();
			const parent = await logger.startSpan({
				level: 'INFO',
				category: 'OPERATION',
				event: 'operation.handle',
				message: '操作処理',
			});
			const child = await logger.startSpan({
				parent: parent.context,
				level: 'DEBUG',
				category: 'PROTECTION',
				event: 'protection.evaluate',
				message: '保護判定',
			});
			await child.end({ result: 'SUCCESS', level: 'DEBUG', message: '判定完了' });

			expect(child.context.traceId).toBe(parent.context.traceId);
			expect(child.context.parentSpanId).toBe(parent.context.spanId);
			expect(sink.entries.at(-1)).toMatchObject({
				traceId: parent.context.traceId,
				spanId: child.context.spanId,
				parentSpanId: parent.context.spanId,
			});
		});

		it('他のコンテキストから受け取った Trace を親にして追跡を継続できる', async () => {
			const { logger } = setup();
			const received = { traceId: uuid(900), spanId: uuid(901), parentSpanId: null };
			const span = await logger.startSpan({
				parent: received,
				level: 'INFO',
				category: 'AUTH',
				event: 'auth.start',
				message: '認証画面を開いた',
			});
			expect(span.context).toEqual({
				traceId: uuid(900),
				spanId: expect.any(String),
				parentSpanId: uuid(901),
			});
		});

		it('終了しない Span は STARTED のままで、自動で SUCCESS を記録しない', async () => {
			const { logger, sink } = setup();
			await logger.startSpan({
				level: 'INFO',
				category: 'OPERATION',
				event: 'operation.execute',
				message: '実行開始',
			});
			expect(sink.entries.map((entry) => entry.result)).toEqual(['STARTED']);
		});

		it('終了時のエラーを記録し、エラーを伴う SUCCESS は reject する', async () => {
			const { logger, sink } = setup();
			const span = await logger.startSpan({
				level: 'INFO',
				category: 'STORAGE',
				event: 'storage.write',
				message: '保存開始',
			});
			await expect(
				span.end({ result: 'SUCCESS', level: 'INFO', message: '保存', error: new Error('x') }),
			).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });

			const other = await logger.startSpan({
				level: 'INFO',
				category: 'STORAGE',
				event: 'storage.write',
				message: '保存開始',
			});
			const ended = await other.end({
				result: 'FAILURE',
				level: 'ERROR',
				message: '保存失敗',
				error: new Error('disk'),
				errorCode: 'STORAGE_WRITE_FAILED',
			});
			expect(ended).toMatchObject({ result: 'FAILURE', errorCode: 'STORAGE_WRITE_FAILED' });
			expect(sink.entries.filter((entry) => entry.result === 'SUCCESS')).toHaveLength(0);
		});

		it('同じ Span を2回終了すると reject し、終了ログを重複させない', async () => {
			const { logger, sink } = setup();
			const span = await logger.startSpan({
				level: 'INFO',
				category: 'SYSTEM',
				event: 'system.init',
				message: '初期化',
			});
			await span.end({ result: 'SUCCESS', level: 'INFO', message: '完了' });
			await expect(
				span.end({ result: 'SUCCESS', level: 'INFO', message: '完了' }),
			).rejects.toBeInstanceOf(AppError);
			expect(sink.entries).toHaveLength(2);
		});

		it('時刻が巻き戻っても durationMs は負にならない', async () => {
			const { logger, clock } = setup();
			const span = await logger.startSpan({
				level: 'INFO',
				category: 'PERFORMANCE',
				event: 'performance.measure',
				message: '計測',
			});
			clock.current = T0 - 1000;
			const ended = await span.end({ result: 'UNKNOWN', level: 'WARN', message: '時刻異常' });
			expect(ended.durationMs).toBe(0);
		});
	});
});
