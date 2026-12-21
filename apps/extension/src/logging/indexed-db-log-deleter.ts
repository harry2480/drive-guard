import { Dexie } from 'dexie';
import { AppError } from '@/src/errors/app-error';
import type { LogDatabase } from '@/src/logging/log-database';

/**
 * 削除対象の期間。日時は UTC の ISO 8601 文字列（`Date#toISOString` の形式）で、from・to とも境界を含む。
 * null はその側を制限しないことを表す（両方 null なら全期間）。
 */
export type LogTimestampRange = {
	readonly from: string | null;
	readonly to: string | null;
};

/** 期間内のログを削除し、削除件数を返す。手動削除（#61）の保存先を差し替えるための型 */
export type DeleteLogsInRange = (range: LogTimestampRange) => Promise<number>;

/**
 * IndexedDB（Dexie）に保存したログを、発生日時（timestamp インデックス）の期間で削除する。
 * 失敗は STORAGE_WRITE_FAILED に正規化して reject する（握りつぶさない）。
 */
export const createIndexedDbLogRangeDeleter =
	(db: LogDatabase): DeleteLogsInRange =>
	async (range) => {
		if (range.from !== null && range.to !== null && range.from > range.to) {
			return 0;
		}
		try {
			return await db.transaction('rw', db.logs, () =>
				db.logs
					.where('timestamp')
					.between(range.from ?? Dexie.minKey, range.to ?? Dexie.maxKey, true, true)
					.delete(),
			);
		} catch (error) {
			throw new AppError('STORAGE_WRITE_FAILED', 'Failed to delete log entries', {
				cause: error,
			});
		}
	};
