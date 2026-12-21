import { Dexie } from 'dexie';
import { AppError } from '@/src/errors/app-error';
import type { LogDatabase, StoredLogRecord } from '@/src/logging/log-database';
import { type LogSearchFilter, matchesLogFilter } from '@/src/logging/log-filter';
import type { LogPage, LogPageRequest, LogQuerySource } from '@/src/logging/log-query';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';

type LogCollection = ReturnType<LogDatabase['logs']['orderBy']>;

/** 新しい順（発生日時の降順、同時刻は id の降順）に並べる比較関数 */
const newestFirst = (a: StoredLogRecord, b: StoredLogRecord): number => {
	if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? 1 : -1;
	if (a.id === b.id) return 0;
	return a.id < b.id ? 1 : -1;
};

/**
 * 値には機密情報が含まれうるため、エラーには不正なフィールド名だけを含める。
 * スキーマ外のフィールド（sizeBytes 等）は取り除く。
 */
const toLogEntry = (record: StoredLogRecord): LogEntry => {
	const parsed = LogEntrySchema.safeParse(record);
	if (!parsed.success) {
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError('STORAGE_READ_FAILED', `Invalid stored log entry: ${paths.join(', ')}`);
	}
	return parsed.data;
};

/**
 * 絞り込み対象がごく少数に限られる ID 条件。該当インデックスで候補を取り出してから並べ替える。
 * 一致件数が少ないため、メモリに展開しても大量ログの一括展開にはならない（NFR-002）。
 */
const selectiveCollection = (
	db: LogDatabase,
	filter: LogSearchFilter,
): LogCollection | undefined => {
	if (filter.traceId !== undefined) return db.logs.where('traceId').equals(filter.traceId);
	if (filter.spanId !== undefined) return db.logs.where('spanId').equals(filter.spanId);
	if (filter.resourceId !== undefined) {
		return db.logs.where('resourceIds').equals(filter.resourceId);
	}
	return undefined;
};

/**
 * 発生日時の順に並んだコレクション。レベル指定時は [level+timestamp]、それ以外は timestamp の
 * インデックスで日時範囲を絞り、カーソルで必要な件数だけ読む。
 */
const orderedCollection = (db: LogDatabase, filter: LogSearchFilter): LogCollection => {
	if (filter.level !== undefined) {
		return db.logs
			.where('[level+timestamp]')
			.between(
				[filter.level, filter.from ?? Dexie.minKey],
				[filter.level, filter.to ?? Dexie.maxKey],
				true,
				true,
			);
	}
	if (filter.from !== undefined || filter.to !== undefined) {
		return db.logs
			.where('timestamp')
			.between(filter.from ?? Dexie.minKey, filter.to ?? Dexie.maxKey, true, true);
	}
	return db.logs.orderBy('timestamp');
};

/**
 * IndexedDB（Dexie）からログを検索する LogQuerySource 実装（要件 FR-037、FR-038）。
 *
 * FR-038 の検索用インデックスで候補を絞り、残りの条件とフリーワードは走査中に判定する。
 * 読み取りの失敗・不正なレコードは STORAGE_READ_FAILED の AppError として reject する。
 */
export class IndexedDbLogQuery implements LogQuerySource {
	readonly #db: LogDatabase;

	constructor(db: LogDatabase) {
		this.#db = db;
	}

	async search({ filter, offset, limit }: LogPageRequest): Promise<LogPage> {
		if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) {
			throw new AppError('STORAGE_READ_FAILED', 'Invalid log page request');
		}
		const records = await this.#read(async () => {
			const matches = (record: StoredLogRecord) => matchesLogFilter(record, filter);
			const selective = selectiveCollection(this.#db, filter);
			if (selective !== undefined) {
				const candidates = await selective.filter(matches).toArray();
				return candidates.sort(newestFirst).slice(offset, offset + limit + 1);
			}
			// 次ページの有無を判定するため1件多く読む
			return orderedCollection(this.#db, filter)
				.reverse()
				.filter(matches)
				.offset(offset)
				.limit(limit + 1)
				.toArray();
		});
		return {
			entries: records.slice(0, limit).map(toLogEntry),
			hasMore: records.length > limit,
		};
	}

	async #read<T>(operation: () => Promise<T>): Promise<T> {
		try {
			return await operation();
		} catch (error) {
			throw new AppError('STORAGE_READ_FAILED', 'Failed to search log entries', { cause: error });
		}
	}
}
