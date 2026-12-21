import { AppError } from '@/src/errors/app-error';
import type { LogDatabase, StoredLogRecord } from '@/src/logging/log-database';
import type { LogSink } from '@/src/logging/log-sink';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';

const textEncoder = new TextEncoder();

/** LogEntry をシリアライズした JSON の UTF-8 バイト数（論理容量の単位、要件 FR-035） */
export const measureLogEntrySize = (entry: LogEntry): number =>
	textEncoder.encode(JSON.stringify(entry)).byteLength;

/**
 * Zod で検証し、スキーマ外のフィールド（sizeBytes 等）を除いた LogEntry を返す。
 * 値には機密情報が含まれうるため、エラーには不正なフィールド名だけを含める。
 */
const parseLogEntry = (
	value: unknown,
	code: 'LOG_PERSIST_FAILED' | 'STORAGE_READ_FAILED',
	label: string,
): LogEntry => {
	const parsed = LogEntrySchema.safeParse(value);
	if (!parsed.success) {
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError(code, `${label}: ${paths.join(', ')}`);
	}
	return parsed.data;
};

const toLogEntry = (record: StoredLogRecord): LogEntry =>
	parseLogEntry(record, 'STORAGE_READ_FAILED', 'Invalid stored log entry');

/**
 * IndexedDB（Dexie）にログを永続保存する LogSink 実装（要件 FR-035）。
 *
 * 書き込み・読み取りの失敗は AppError に正規化して reject する（握りつぶさない）。
 * 失敗時の再試行や緊急バッファへの退避は呼び出し側（#28）で行う。
 */
export class IndexedDbLogStore implements LogSink {
	readonly #db: LogDatabase;

	constructor(db: LogDatabase) {
		this.#db = db;
	}

	async write(entry: LogEntry): Promise<void> {
		const validated = parseLogEntry(entry, 'LOG_PERSIST_FAILED', 'Invalid log entry');
		const record: StoredLogRecord = {
			...validated,
			sizeBytes: measureLogEntrySize(validated),
		};
		try {
			// 同じ id の既存ログを上書きしないよう add を使う
			await this.#db.logs.add(record);
		} catch (error) {
			throw new AppError('LOG_PERSIST_FAILED', 'Failed to persist log entry', { cause: error });
		}
	}

	/** id でログを取得する。存在しない場合は undefined */
	async get(id: string): Promise<LogEntry | undefined> {
		const record = await this.#read(() => this.#db.logs.get(id));
		return record === undefined ? undefined : toLogEntry(record);
	}

	/** 発生日時の昇順（reverse 指定時は降順）でログを取得する */
	async list(
		options: { readonly limit?: number; readonly reverse?: boolean } = {},
	): Promise<LogEntry[]> {
		const records = await this.#read(() => {
			let collection = this.#db.logs.orderBy('timestamp');
			if (options.reverse === true) {
				collection = collection.reverse();
			}
			if (options.limit !== undefined) {
				collection = collection.limit(options.limit);
			}
			return collection.toArray();
		});
		return records.map(toLogEntry);
	}

	/** 保存件数 */
	count(): Promise<number> {
		return this.#read(() => this.#db.logs.count());
	}

	/** 保存済みログのシリアライズ済みサイズの合計（バイト）。IndexedDB の管理領域は含まない */
	async getLogicalSize(): Promise<number> {
		// sizeBytes インデックスのキーだけを読み、レコード本体を読み込まずに集計する
		const sizes = await this.#read(() => this.#db.logs.orderBy('sizeBytes').keys());
		return sizes.reduce<number>((total, size) => total + Number(size), 0);
	}

	async #read<T>(operation: () => Promise<T>): Promise<T> {
		try {
			return await operation();
		} catch (error) {
			throw new AppError('STORAGE_READ_FAILED', 'Failed to read log entries', { cause: error });
		}
	}
}
