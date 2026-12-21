import type { LogEntry } from '@/src/schemas/log-entry';

/** n から決定的な UUID を作る */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** テスト用の LogEntry。実在のアカウント情報は含めない */
export const logEntry = (n: number, overrides: Partial<LogEntry> = {}): LogEntry => ({
	id: uuid(n),
	schemaVersion: 1,
	timestamp: `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}.000Z`,
	level: 'INFO',
	category: 'PROTECTION',
	event: 'protection.evaluated',
	message: `ログ${n}`,
	module: 'protection',
	traceId: uuid(1000 + n),
	spanId: uuid(2000 + n),
	parentSpanId: null,
	operationId: null,
	accountId: 'account-1',
	resourceIds: ['resource-1'],
	operation: 'TRASH',
	result: 'BLOCKED',
	durationMs: 3,
	errorCode: null,
	errorMessage: null,
	stackTrace: null,
	extensionVersion: '1.0.0',
	context: {},
	...overrides,
});
