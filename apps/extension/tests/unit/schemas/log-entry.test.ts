import { LogEntrySchema, type LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';
import { T0, UUID_1, UUID_2, UUID_3 } from './fixtures';

const valid: LogEntry = {
	id: UUID_1,
	schemaVersion: 1,
	timestamp: T0,
	level: 'INFO',
	category: 'PROTECTION',
	event: 'protection.evaluated',
	message: '保護判定を実行した',
	module: 'protection',
	traceId: UUID_2,
	spanId: UUID_3,
	parentSpanId: null,
	operationId: null,
	accountId: 'account-1',
	resourceIds: ['file-1'],
	operation: 'TRASH',
	result: 'SUCCESS',
	durationMs: 12.5,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '0.0.0',
	context: { status: 'DIRECT' },
};

describe('LogEntrySchema', () => {
	it('正しいログを受け付ける', () => {
		expect(LogEntrySchema.parse(valid)).toEqual(valid);
	});

	it('操作に紐づかないログ（null 項目）を受け付ける', () => {
		const result = LogEntrySchema.safeParse({
			...valid,
			traceId: null,
			spanId: null,
			accountId: null,
			resourceIds: [],
			operation: null,
			durationMs: null,
			context: {},
		});
		expect(result.success).toBe(true);
	});

	it('定義外のレベル・分類・結果を拒否する', () => {
		expect(LogEntrySchema.safeParse({ ...valid, level: 'TRACE' }).success).toBe(false);
		expect(LogEntrySchema.safeParse({ ...valid, category: 'MISC' }).success).toBe(false);
		expect(LogEntrySchema.safeParse({ ...valid, result: 'OK' }).success).toBe(false);
	});

	it('UTC でないタイムスタンプ、負の処理時間、0 以下のスキーマバージョンを拒否する', () => {
		expect(
			LogEntrySchema.safeParse({ ...valid, timestamp: '2026-01-01T09:00:00+09:00' }).success,
		).toBe(false);
		expect(LogEntrySchema.safeParse({ ...valid, durationMs: -1 }).success).toBe(false);
		expect(LogEntrySchema.safeParse({ ...valid, schemaVersion: 0 }).success).toBe(false);
	});

	it('context がオブジェクトでない場合は拒否する', () => {
		expect(LogEntrySchema.safeParse({ ...valid, context: 'text' }).success).toBe(false);
		expect(LogEntrySchema.safeParse({ ...valid, context: null }).success).toBe(false);
	});
});
