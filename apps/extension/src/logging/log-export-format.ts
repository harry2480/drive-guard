import { z } from 'zod';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';

/**
 * ログエクスポートの出力形式ごとの直列化（要件 FR-040、AC-057〜059・070）。
 *
 * 大量ログを一括でメモリ展開しないよう、ヘッダー・各レコード・フッターを
 * 個別の文字列チャンクとして生成し、呼び出し側で逐次書き出す。
 */

export const LOG_EXPORT_FORMATS = ['json', 'jsonl', 'csv'] as const;
export const LogExportFormatSchema = z.enum(LOG_EXPORT_FORMATS);
export type LogExportFormat = z.infer<typeof LogExportFormatSchema>;

/** 出力形式ごとの MIME タイプ */
export const LOG_EXPORT_MIME_TYPES: Record<LogExportFormat, string> = {
	json: 'application/json',
	jsonl: 'application/x-ndjson',
	csv: 'text/csv;charset=utf-8',
};

/** CSV の列。LogEntry のフィールドをスキーマの定義順で並べる */
export const LOG_EXPORT_CSV_COLUMNS = Object.keys(LogEntrySchema.shape) as (keyof LogEntry)[];

/** CSV の改行（RFC 4180） */
const CSV_LINE_BREAK = '\r\n';

/** 表計算ソフトが日本語を文字化けさせずに UTF-8 と判定するための BOM */
const UTF8_BOM = '\uFEFF';

/**
 * 表計算ソフトが数式として解釈しうる先頭文字。
 * `=` `+` `-` `@`（全角を含む）は先頭の空白の後にあっても数式になりうる。タブ・CR は先頭にあるだけで危険。
 */
const FORMULA_PREFIX_PATTERN = /^(?:[\s\u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|[\t\r])/;

/** 数式として解釈されうる値の先頭に `'` を付け、文字列として扱わせる（AC-070） */
export const neutralizeCsvFormula = (value: string): string =>
	FORMULA_PREFIX_PATTERN.test(value) ? `'${value}` : value;

/** カンマ・ダブルクォート・改行を含む値をダブルクォートで囲む（RFC 4180） */
const quoteCsvField = (value: string): string =>
	/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

const toCsvText = (value: LogEntry[keyof LogEntry]): string => {
	if (value === null) {
		return '';
	}
	if (typeof value === 'string') {
		return value;
	}
	if (typeof value === 'number') {
		return String(value);
	}
	// resourceIds（配列）と context（オブジェクト）は JSON 文字列で1セルに収める
	return JSON.stringify(value);
};

/** CSV の1セル分の値を生成する。数式インジェクション対策の後に RFC 4180 のクォートを行う */
export const toCsvField = (value: LogEntry[keyof LogEntry]): string =>
	quoteCsvField(neutralizeCsvFormula(toCsvText(value)));

const toCsvRecord = (entry: LogEntry): string =>
	LOG_EXPORT_CSV_COLUMNS.map((column) => toCsvField(entry[column])).join(',') + CSV_LINE_BREAK;

/** 出力形式ごとの直列化処理 */
export type LogExportSerializer = {
	/** 先頭に出力する文字列 */
	readonly header: () => string;
	/** 1件分の文字列。index は出力順の 0 始まり */
	readonly record: (entry: LogEntry, index: number) => string;
	/** 末尾に出力する文字列。count は出力件数 */
	readonly footer: (count: number) => string;
};

const SERIALIZERS: Record<LogExportFormat, LogExportSerializer> = {
	// JSON 配列。0件でも `[]` になる
	json: {
		header: () => '[',
		record: (entry, index) => `${index === 0 ? '\n' : ',\n'}${JSON.stringify(entry)}`,
		footer: (count) => (count === 0 ? ']\n' : '\n]\n'),
	},
	// 1行1レコードの JSON Lines
	jsonl: {
		header: () => '',
		record: (entry) => `${JSON.stringify(entry)}\n`,
		footer: () => '',
	},
	csv: {
		header: () => UTF8_BOM + LOG_EXPORT_CSV_COLUMNS.join(',') + CSV_LINE_BREAK,
		record: (entry) => toCsvRecord(entry),
		footer: () => '',
	},
};

export const getLogExportSerializer = (format: LogExportFormat): LogExportSerializer =>
	SERIALIZERS[format];

const pad = (value: number): string => String(value).padStart(2, '0');

/**
 * エクスポートファイル名。日時は UTC（例: `drive-guard-logs-20261221T103000Z.csv`）。
 * 絞り込み条件での出力は `-filtered`、匿名化した出力は `-anonymized` を付けて区別する。
 */
export const buildLogExportFileName = (
	format: LogExportFormat,
	scope: 'all' | 'filtered',
	nowMs: number,
	anonymized = false,
): string => {
	const date = new Date(nowMs);
	const stamp = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
	const suffix = `${scope === 'filtered' ? '-filtered' : ''}${anonymized ? '-anonymized' : ''}`;
	return `drive-guard-logs${suffix}-${stamp}.${format}`;
};
