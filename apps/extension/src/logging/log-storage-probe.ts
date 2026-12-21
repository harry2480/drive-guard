import type { LogStorageCheckResult } from '@/src/logging/resilient-log-sink';

/** 容量確認に必要なログストアの読み取り操作（IndexedDbLogStore が満たす） */
export type LogStorageStats = {
	count(): Promise<number>;
	getLogicalSize(): Promise<number>;
};

/** ローテーションが必要と判断する上限（要件 FR-035 の最大保持件数・最大使用容量を渡す） */
export type LogStorageLimits = {
	readonly maxEntries: number;
	readonly maxBytes: number;
};

/**
 * ログ保存失敗時の容量・利用可能性の確認処理を生成する（要件 FR-044 手順3）。
 *
 * 件数と論理容量を読み取れればストレージは利用可能とみなし、いずれかが上限以上ならローテーションを要求する。
 * 読み取りに失敗した場合は reject する（ResilientLogSink が利用不可として扱う）。
 */
export const createLogStorageProbe =
	(store: LogStorageStats, limits: LogStorageLimits): (() => Promise<LogStorageCheckResult>) =>
	async () => {
		const [count, size] = await Promise.all([store.count(), store.getLogicalSize()]);
		return {
			available: true,
			rotationRequired: count >= limits.maxEntries || size >= limits.maxBytes,
		};
	};
