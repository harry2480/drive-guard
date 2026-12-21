import { EmergencyLogBuffer } from '@/src/logging/emergency-log-buffer';
import { measureLogEntrySize } from '@/src/logging/indexed-db-log-store';
import type { LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const entry = (n: number, message = `ログ${n}`): LogEntry => ({
	id: uuid(n),
	schemaVersion: 1,
	timestamp: '2026-01-01T00:00:00.000Z',
	level: 'INFO',
	category: 'STORAGE',
	event: 'test.event',
	message,
	module: 'test',
	traceId: null,
	spanId: null,
	parentSpanId: null,
	operationId: null,
	accountId: null,
	resourceIds: [],
	operation: null,
	result: 'FAILURE',
	durationMs: null,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '1.0.0',
	context: {},
});

describe('EmergencyLogBuffer', () => {
	it('既定の上限は 1,000件・1MB で、件数の上限を超えると古いものから破棄する', () => {
		const buffer = new EmergencyLogBuffer();
		for (let n = 1; n <= 1001; n += 1) {
			buffer.push(entry(n));
		}
		expect(buffer.size).toBe(1000);
		expect(buffer.droppedCount).toBe(1);
		expect(buffer.entries[0]?.id).toBe(uuid(2));
		expect(buffer.entries.at(-1)?.id).toBe(uuid(1001));
	});

	it('既定の容量上限 1MB を超えると古いものから破棄する', () => {
		const buffer = new EmergencyLogBuffer();
		const large = (n: number) => entry(n, 'あ'.repeat(1900));
		const size = measureLogEntrySize(large(1));
		const fits = Math.floor((1024 * 1024) / size);
		for (let n = 1; n <= fits + 1; n += 1) {
			buffer.push(large(n));
		}
		expect(buffer.size).toBe(fits);
		expect(buffer.totalBytes).toBeLessThanOrEqual(1024 * 1024);
		expect(buffer.droppedCount).toBe(1);
		expect(buffer.has(uuid(1))).toBe(false);
	});

	it('1件で容量上限を超えるログは保持せず破棄件数に数える', () => {
		const buffer = new EmergencyLogBuffer({ maxEntries: 10, maxBytes: 100 });
		buffer.push(entry(1));
		expect(buffer.size).toBe(0);
		expect(buffer.droppedCount).toBe(1);
	});

	it('同じ id のログは重複して保持しない', () => {
		const buffer = new EmergencyLogBuffer();
		buffer.push(entry(1));
		buffer.push(entry(1));
		expect(buffer.size).toBe(1);
	});

	it('remove で取り除くと件数と容量が減る', () => {
		const buffer = new EmergencyLogBuffer();
		buffer.push(entry(1));
		buffer.push(entry(2));
		buffer.remove(uuid(1));
		buffer.remove(uuid(99));
		expect(buffer.entries.map((e) => e.id)).toEqual([uuid(2)]);
		expect(buffer.totalBytes).toBe(measureLogEntrySize(entry(2)));
	});
});
