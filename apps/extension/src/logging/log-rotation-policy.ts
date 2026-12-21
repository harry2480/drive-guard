import type { LogCategory, LogLevel } from '@/src/schemas/enums';

/**
 * ログローテーションの判定規則（要件 FR-035・FR-036、AC-061〜063）。
 *
 * ストレージや時刻に依存しない純粋な関数だけを置き、IndexedDB の走査と削除は `log-rotator.ts` で行う。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** ローテーションの上限値 */
export type LogRotationLimits = {
	/** 保持期間（ミリ秒）。これより古いログは重要度にかかわらず削除する */
	readonly retentionMs: number;
	/** 最大保持件数 */
	readonly maxCount: number;
	/** 最大論理容量（シリアライズ済み LogEntry の UTF-8 バイト数の合計） */
	readonly maxBytes: number;
};

/** 要件 FR-035 の上限値（90日間、100,000件、100MB） */
export const DEFAULT_LOG_ROTATION_LIMITS: LogRotationLimits = {
	retentionMs: 90 * DAY_MS,
	maxCount: 100_000,
	maxBytes: 100 * 1024 * 1024,
};

/** 件数・容量がこの割合に達したら「上限接近」としてローテーションを実行する */
const NEAR_CAPACITY_RATIO = 0.9;

/**
 * 件数・容量超過時の削除順序（先頭から削除する）。
 * PROTECTED は FATAL とセキュリティ関連ログ（分類 SECURITY）で、レベルにかかわらず最後まで残す。
 */
export const ROTATION_TIERS = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'PROTECTED'] as const;
export type RotationTier = (typeof ROTATION_TIERS)[number];

/** ローテーション対象の判定に使うログの属性 */
export type RotationCandidate = {
	readonly id: string;
	readonly level: LogLevel;
	readonly category: LogCategory;
	readonly sizeBytes: number;
};

/** ログが属する削除順序の区分を返す */
export const getRotationTier = (
	record: Pick<RotationCandidate, 'level' | 'category'>,
): RotationTier => {
	if (record.category === 'SECURITY' || record.level === 'FATAL') {
		return 'PROTECTED';
	}
	return record.level;
};

/**
 * 保持期間の境界となる日時（UTC の ISO 8601 文字列）。
 * timestamp がこれより前のログを保持期間超過として削除する。
 */
export const getRetentionCutoff = (now: number, limits: LogRotationLimits): string =>
	new Date(now - limits.retentionMs).toISOString();

/** 現在の使用量 */
export type LogUsage = {
	readonly count: number;
	readonly bytes: number;
};

/** 上限を超えている量。超えていなければ 0 */
export type LogOverflow = {
	readonly excessCount: number;
	readonly excessBytes: number;
};

export const computeOverflow = (usage: LogUsage, limits: LogRotationLimits): LogOverflow => ({
	excessCount: Math.max(0, usage.count - limits.maxCount),
	excessBytes: Math.max(0, usage.bytes - limits.maxBytes),
});

export const hasOverflow = (overflow: LogOverflow): boolean =>
	overflow.excessCount > 0 || overflow.excessBytes > 0;

/** 件数または容量が上限の ratio 倍以上か */
export const isNearCapacity = (
	usage: LogUsage,
	limits: LogRotationLimits,
	ratio: number = NEAR_CAPACITY_RATIO,
): boolean => usage.count >= limits.maxCount * ratio || usage.bytes >= limits.maxBytes * ratio;

/**
 * 件数・容量超過分の削除対象を選ぶ。
 * 削除順序に従って古い順に `take` で候補を渡し、`isSatisfied` が true になったら選択を終える。
 */
export type OverflowSelection = {
	isSatisfied(): boolean;
	take(candidate: RotationCandidate): void;
	readonly selectedIds: readonly string[];
	readonly selectedByTier: Readonly<Record<RotationTier, number>>;
};

export const createOverflowSelection = (overflow: LogOverflow): OverflowSelection => {
	const selectedIds: string[] = [];
	const selectedByTier: Record<RotationTier, number> = {
		DEBUG: 0,
		INFO: 0,
		WARN: 0,
		ERROR: 0,
		PROTECTED: 0,
	};
	let remainingCount = overflow.excessCount;
	let remainingBytes = overflow.excessBytes;

	return {
		isSatisfied: () => remainingCount <= 0 && remainingBytes <= 0,
		take: (candidate) => {
			selectedIds.push(candidate.id);
			selectedByTier[getRotationTier(candidate)] += 1;
			remainingCount -= 1;
			remainingBytes -= candidate.sizeBytes;
		},
		selectedIds,
		selectedByTier,
	};
};
