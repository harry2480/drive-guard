import {
	buildLogExportFileName,
	getLogExportSerializer,
	LOG_EXPORT_CSV_COLUMNS,
	type LogExportFormat,
	neutralizeCsvFormula,
	toCsvField,
} from '@/src/logging/log-export-format';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';
import { logEntry, parseCsv } from './log-export-fixtures';

const serialize = (format: LogExportFormat, entries: readonly LogEntry[]): string => {
	const serializer = getLogExportSerializer(format);
	return (
		serializer.header() +
		entries.map((entry, index) => serializer.record(entry, index)).join('') +
		serializer.footer(entries.length)
	);
};

const entries = [
	logEntry(1),
	logEntry(2, {
		level: 'ERROR',
		message: 'カンマ, "引用符" と\n改行を含む',
		errorCode: 'LOG_PERSIST_FAILED',
		errorMessage: 'Error: failed',
		context: { nested: 'a,b', count: 2 },
		resourceIds: [],
		durationMs: null,
	}),
];

describe('JSON 出力（AC-057）', () => {
	it('LogEntry の配列として JSON.parse でき、元の値と一致する', () => {
		const parsed: unknown = JSON.parse(serialize('json', entries));
		expect(parsed).toEqual(entries);
		expect(LogEntrySchema.array().parse(parsed)).toEqual(entries);
	});

	it('0件でも空配列の正しい JSON になる', () => {
		expect(JSON.parse(serialize('json', []))).toEqual([]);
	});
});

describe('JSONL 出力（AC-058）', () => {
	it('1行1件で、各行を JSON.parse できる', () => {
		const text = serialize('jsonl', entries);
		expect(text.endsWith('\n')).toBe(true);
		const lines = text.split('\n').filter((line) => line !== '');
		expect(lines).toHaveLength(2);
		expect(lines.map((line) => JSON.parse(line))).toEqual(entries);
	});

	it('メッセージ中の改行はエスケープされ、行が分割されない', () => {
		const lines = serialize('jsonl', [entries[1] as LogEntry]).split('\n');
		expect(lines).toEqual([JSON.stringify(entries[1]), '']);
	});

	it('0件では空文字になる', () => {
		expect(serialize('jsonl', [])).toBe('');
	});
});

describe('CSV 出力（AC-059）', () => {
	it('BOM・ヘッダー行・CRLF 区切りで、全列を出力する', () => {
		const text = serialize('csv', entries);
		expect(text.startsWith('\uFEFF')).toBe(true);
		const rows = parseCsv(text.slice(1));
		expect(rows[0]).toEqual(LOG_EXPORT_CSV_COLUMNS);
		expect(LOG_EXPORT_CSV_COLUMNS).toEqual(Object.keys(LogEntrySchema.shape));
		expect(rows).toHaveLength(3);
		for (const row of rows) {
			expect(row).toHaveLength(LOG_EXPORT_CSV_COLUMNS.length);
		}
	});

	it('カンマ・引用符・改行を含む値を RFC 4180 に従って復元できる', () => {
		const rows = parseCsv(serialize('csv', entries).slice(1));
		const header = rows[0] as string[];
		const row = rows[2] as string[];
		const cell = (column: keyof LogEntry) => row[header.indexOf(column)];
		expect(cell('message')).toBe('カンマ, "引用符" と\n改行を含む');
		expect(cell('durationMs')).toBe('');
		expect(cell('resourceIds')).toBe('[]');
		expect(JSON.parse(cell('context') as string)).toEqual({ nested: 'a,b', count: 2 });
		expect(cell('errorCode')).toBe('LOG_PERSIST_FAILED');
	});

	it('配列は JSON 文字列として1セルに収める', () => {
		const rows = parseCsv(serialize('csv', [logEntry(1)]).slice(1));
		const header = rows[0] as string[];
		const cell = (rows[1] as string[])[header.indexOf('resourceIds')] as string;
		expect(JSON.parse(cell)).toEqual(['resource-1', 'resource-2']);
	});

	it('0件ではヘッダー行だけになる', () => {
		expect(parseCsv(serialize('csv', []).slice(1))).toEqual([LOG_EXPORT_CSV_COLUMNS]);
	});
});

describe('CSV の数式インジェクション対策（AC-070）', () => {
	it.each([
		'=SUM(A1:A2)',
		'+1+1',
		'-2+3',
		'@cmd',
		'\tTAB',
		'\rCR',
		' =1+1',
		'\u3000=1+1',
		'＝1+1',
		'＋1',
		'－1',
		'＠cmd',
	])('%j の先頭に引用符を付けて文字列として扱わせる', (value) => {
		expect(neutralizeCsvFormula(value)).toBe(`'${value}`);
	});

	it.each(['通常のメッセージ', '2026-01-01T00:00:00.000Z', 'a=b', '', '1-2'])(
		'%j は変更しない',
		(value) => {
			expect(neutralizeCsvFormula(value)).toBe(value);
		},
	);

	it('数式対策の後に必要ならクォートする', () => {
		expect(toCsvField('=HYPERLINK("http://example.invalid","x")')).toBe(
			`"'=HYPERLINK(""http://example.invalid"",""x"")"`,
		);
	});

	it('CSV 出力全体で数式になりうるセルが残らない', () => {
		const malicious = logEntry(3, {
			message: '=1+1',
			event: '+event',
			module: '-module',
			accountId: '@account',
			errorMessage: '\t=cmd',
			resourceIds: ['=resource'],
		});
		const rows = parseCsv(serialize('csv', [malicious]).slice(1));
		const header = rows[0] as string[];
		const row = rows[1] as string[];
		const cell = (column: keyof LogEntry) => row[header.indexOf(column)];
		expect(cell('message')).toBe("'=1+1");
		expect(cell('event')).toBe("'+event");
		expect(cell('module')).toBe("'-module");
		expect(cell('accountId')).toBe("'@account");
		expect(cell('errorMessage')).toBe("'\t=cmd");
		for (const value of row) {
			expect(value).not.toMatch(/^[\s\u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/);
		}
	});
});

describe('buildLogExportFileName', () => {
	const now = Date.UTC(2026, 11, 21, 3, 4, 5);

	it('UTC の日時と拡張子を含むファイル名を返す', () => {
		expect(buildLogExportFileName('csv', 'all', now)).toBe('drive-guard-logs-20261221T030405Z.csv');
	});

	it('絞り込み出力は filtered を付ける', () => {
		expect(buildLogExportFileName('jsonl', 'filtered', now)).toBe(
			'drive-guard-logs-filtered-20261221T030405Z.jsonl',
		);
	});

	it('匿名化した出力は anonymized を付ける', () => {
		expect(buildLogExportFileName('json', 'filtered', now, true)).toBe(
			'drive-guard-logs-filtered-anonymized-20261221T030405Z.json',
		);
	});
});
