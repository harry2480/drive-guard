import { InMemoryLogSink } from '@/src/logging/log-sink';
import type { LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';

const entry = (id: string): LogEntry => ({
	id,
	schemaVersion: 1,
	timestamp: '2026-01-01T00:00:00.000Z',
	level: 'INFO',
	category: 'SYSTEM',
	event: 'test.event',
	message: 'テスト',
	module: 'test',
	traceId: null,
	spanId: null,
	parentSpanId: null,
	operationId: null,
	accountId: null,
	resourceIds: [],
	operation: null,
	result: 'UNKNOWN',
	durationMs: null,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '0.0.0',
	context: {},
});

describe('InMemoryLogSink', () => {
	it('保存した順に LogEntry を返す', async () => {
		const sink = new InMemoryLogSink();
		await sink.write(entry('00000000-0000-4000-8000-000000000001'));
		await sink.write(entry('00000000-0000-4000-8000-000000000002'));
		expect(sink.entries.map((e) => e.id)).toEqual([
			'00000000-0000-4000-8000-000000000001',
			'00000000-0000-4000-8000-000000000002',
		]);
	});

	it('返した配列を変更しても保存内容は変わらない', async () => {
		const sink = new InMemoryLogSink();
		await sink.write(entry('00000000-0000-4000-8000-000000000001'));
		(sink.entries as LogEntry[]).pop();
		expect(sink.entries).toHaveLength(1);
	});
});
