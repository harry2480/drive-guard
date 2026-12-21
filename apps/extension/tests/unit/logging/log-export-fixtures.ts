import type { LogEntry } from '@/src/schemas/log-entry';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** エクスポートのテスト用 LogEntry。timestamp は n 秒後 */
export const logEntry = (n: number, overrides: Partial<LogEntry> = {}): LogEntry => ({
	id: uuid(n),
	schemaVersion: 1,
	timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
	level: 'INFO',
	category: 'PROTECTION',
	event: 'protection.evaluated',
	message: `ログ${n}`,
	module: 'protection',
	traceId: uuid(100_000 + n),
	spanId: uuid(200_000 + n),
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

/** RFC 4180 の CSV を行・セルに分解する（テスト用の最小実装） */
export const parseCsv = (text: string): string[][] => {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let inQuotes = false;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (inQuotes) {
			if (char === '"' && text[i + 1] === '"') {
				field += '"';
				i++;
			} else if (char === '"') {
				inQuotes = false;
			} else {
				field += char;
			}
		} else if (char === '"') {
			inQuotes = true;
		} else if (char === ',') {
			row.push(field);
			field = '';
		} else if (char === '\r' && text[i + 1] === '\n') {
			row.push(field);
			rows.push(row);
			row = [];
			field = '';
			i++;
		} else {
			field += char;
		}
	}
	if (inQuotes) {
		throw new Error('閉じられていないクォートがあります');
	}
	if (field !== '' || row.length > 0) {
		row.push(field);
		rows.push(row);
	}
	return rows;
};
