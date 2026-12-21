import { AppError } from '@/src/errors/app-error';
import type { LogDatabase, StoredLogRecord } from '@/src/logging/log-database';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';

/**
 * IndexedDB のログを発生日時の昇順で一定件数ずつ読み出す（要件 FR-040）。
 * 全件を一度に toArray せず、バッチごとに読み出すことで大量ログを一括でメモリ展開しない。
 */

/** 既定のバッチ件数 */
export const DEFAULT_LOG_READ_BATCH_SIZE = 500;

/** ログをバッチ単位で読み出す関数。エクスポート処理に注入する */
export type LogBatchReader = (batchSize: number) => AsyncIterable<readonly LogEntry[]>;

/** 値には機密情報が含まれうるため、エラーには不正なフィールド名だけを含める */
const toLogEntry = (record: StoredLogRecord): LogEntry => {
	const parsed = LogEntrySchema.safeParse(record);
	if (!parsed.success) {
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError('STORAGE_READ_FAILED', `Invalid stored log entry: ${paths.join(', ')}`);
	}
	return parsed.data;
};

/**
 * timestamp インデックスによるキーセット方式で読み出す。
 * offset 方式と違い、読み出し中に古いログがローテーションで削除されても読み飛ばしが起きない。
 * 同じ timestamp のレコードは主キー順に並ぶため、直前のバッチで読んだ id を除いて続きを読む。
 */
export const createIndexedDbLogBatchReader =
	(db: LogDatabase): LogBatchReader =>
	(batchSize) => {
		if (!Number.isInteger(batchSize) || batchSize <= 0) {
			throw new AppError('STORAGE_READ_FAILED', `Invalid batch size: ${batchSize}`);
		}
		return (async function* () {
			let lastTimestamp: string | null = null;
			let readAtLastTimestamp = new Set<string>();
			for (;;) {
				const cursorTimestamp = lastTimestamp;
				const seen = readAtLastTimestamp;
				let records: StoredLogRecord[];
				try {
					const collection =
						cursorTimestamp === null
							? db.logs.orderBy('timestamp')
							: db.logs
									.where('timestamp')
									.aboveOrEqual(cursorTimestamp)
									.filter((record) => record.timestamp !== cursorTimestamp || !seen.has(record.id));
					records = await collection.limit(batchSize).toArray();
				} catch (error) {
					throw new AppError('STORAGE_READ_FAILED', 'Failed to read log entries', { cause: error });
				}
				if (records.length === 0) {
					return;
				}
				const entries = records.map(toLogEntry);
				for (const entry of entries) {
					if (entry.timestamp !== lastTimestamp) {
						lastTimestamp = entry.timestamp;
						readAtLastTimestamp = new Set();
					}
					readAtLastTimestamp.add(entry.id);
				}
				yield entries;
				if (records.length < batchSize) {
					return;
				}
			}
		})();
	};
