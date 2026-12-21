import { Dexie } from 'dexie';
import { AppError } from '@/src/errors/app-error';
import type { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import type { LogDatabase, StoredLogRecord } from '@/src/logging/log-database';
import {
	computeOverflow,
	createOverflowSelection,
	DEFAULT_LOG_ROTATION_LIMITS,
	getRetentionCutoff,
	getRotationTier,
	hasOverflow,
	type LogRotationLimits,
	type OverflowSelection,
	ROTATION_TIERS,
	type RotationTier,
} from '@/src/logging/log-rotation-policy';
import type { Logger } from '@/src/logging/logger';

/** ローテーションを実行した契機 */
export type LogRotationTrigger = 'STARTUP' | 'SCHEDULED' | 'NEAR_CAPACITY';

/** 削除理由 */
type LogRotationReason = 'RETENTION_EXCEEDED' | 'COUNT_LIMIT_EXCEEDED' | 'SIZE_LIMIT_EXCEEDED';

export type LogRotationResult = {
	readonly trigger: LogRotationTrigger;
	/** 削除理由。何も削除しなかった場合は空 */
	readonly reasons: readonly LogRotationReason[];
	/** 保持期間超過で削除した件数 */
	readonly expiredCount: number;
	/** 件数・容量超過で削除した件数（区分別） */
	readonly overflowCountByTier: Readonly<Record<RotationTier, number>>;
	readonly deletedCount: number;
	/** ローテーション後の件数と論理容量 */
	readonly remainingCount: number;
	readonly remainingBytes: number;
};

export type LogRotatorDependencies = {
	readonly db: LogDatabase;
	/** 件数・論理容量の取得に使う */
	readonly store: Pick<IndexedDbLogStore, 'count' | 'getLogicalSize'>;
	/** ローテーションの開始・結果を記録する Logger */
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	readonly limits?: LogRotationLimits;
};

/** 件数・容量超過時に level 単位で走査する区分（PROTECTED は level をまたぐため別に走査する） */
const LEVEL_TIERS = ROTATION_TIERS.filter(
	(tier): tier is Exclude<RotationTier, 'PROTECTED'> => tier !== 'PROTECTED',
);

const collectReasons = (
	expiredCount: number,
	overflow: ReturnType<typeof computeOverflow>,
): LogRotationReason[] => {
	const reasons: LogRotationReason[] = [];
	if (expiredCount > 0) {
		reasons.push('RETENTION_EXCEEDED');
	}
	if (overflow.excessCount > 0) {
		reasons.push('COUNT_LIMIT_EXCEEDED');
	}
	if (overflow.excessBytes > 0) {
		reasons.push('SIZE_LIMIT_EXCEEDED');
	}
	return reasons;
};

/**
 * ログローテーション（要件 FR-036、AC-061〜063）。
 *
 * 1. 保持期間（90日）を超えたログを重要度にかかわらず削除する
 * 2. 件数・論理容量が上限を超えていれば、DEBUG→INFO→WARN→ERROR→FATAL・セキュリティ関連の順に
 *    各区分の古いログから、上限以下になるまで削除する
 *
 * 開始・削除件数・削除理由・結果は Logger で記録する。失敗時は LOG_ROTATION_FAILED で reject する。
 * 同時に呼ばれた場合は実行中のローテーションの結果を返す（二重実行しない）。
 */
export class LogRotator {
	readonly #db: LogDatabase;
	readonly #store: LogRotatorDependencies['store'];
	readonly #logger: Logger;
	readonly #now: () => number;
	readonly #limits: LogRotationLimits;
	#running: Promise<LogRotationResult> | null = null;

	constructor(deps: LogRotatorDependencies) {
		this.#db = deps.db;
		this.#store = deps.store;
		this.#logger = deps.logger;
		this.#now = deps.now;
		this.#limits = deps.limits ?? DEFAULT_LOG_ROTATION_LIMITS;
	}

	rotate(trigger: LogRotationTrigger): Promise<LogRotationResult> {
		if (this.#running !== null) {
			return this.#running;
		}
		const running = this.#rotate(trigger).finally(() => {
			this.#running = null;
		});
		this.#running = running;
		return running;
	}

	async #rotate(trigger: LogRotationTrigger): Promise<LogRotationResult> {
		const span = await this.#logger.startSpan({
			level: 'INFO',
			category: 'LOGGING',
			event: 'log.rotation',
			message: 'Log rotation started',
			context: { trigger },
		});

		let result: LogRotationResult;
		try {
			result = await this.#execute(trigger);
		} catch (error) {
			try {
				await span.end({
					result: 'FAILURE',
					level: 'ERROR',
					message: 'Log rotation failed',
					error,
					errorCode: 'LOG_ROTATION_FAILED',
					context: { trigger },
				});
			} catch (logError) {
				throw new AppError('LOG_ROTATION_FAILED', 'Log rotation failed', {
					cause: new AggregateError([error, logError], 'Failed to record log rotation failure'),
				});
			}
			throw new AppError('LOG_ROTATION_FAILED', 'Log rotation failed', { cause: error });
		}

		await span.end({
			result: 'SUCCESS',
			level: 'INFO',
			message: `Log rotation completed: ${result.deletedCount} entries deleted`,
			context: {
				trigger,
				reasons: result.reasons,
				deletedCount: result.deletedCount,
				expiredCount: result.expiredCount,
				debugDeletedCount: result.overflowCountByTier.DEBUG,
				infoDeletedCount: result.overflowCountByTier.INFO,
				warnDeletedCount: result.overflowCountByTier.WARN,
				errorDeletedCount: result.overflowCountByTier.ERROR,
				protectedDeletedCount: result.overflowCountByTier.PROTECTED,
				remainingCount: result.remainingCount,
				remainingBytes: result.remainingBytes,
			},
		});
		return result;
	}

	async #execute(trigger: LogRotationTrigger): Promise<LogRotationResult> {
		const expiredCount = await this.#deleteExpired();

		const usage = {
			count: await this.#store.count(),
			bytes: await this.#store.getLogicalSize(),
		};
		const overflow = computeOverflow(usage, this.#limits);
		const selection = createOverflowSelection(overflow);
		if (hasOverflow(overflow)) {
			await this.#selectOverflow(selection);
			await this.#db.logs.bulkDelete([...selection.selectedIds]);
		}

		const overflowCount = selection.selectedIds.length;
		return {
			trigger,
			reasons: collectReasons(expiredCount, overflow),
			expiredCount,
			overflowCountByTier: { ...selection.selectedByTier },
			deletedCount: expiredCount + overflowCount,
			remainingCount: overflowCount > 0 ? await this.#store.count() : usage.count,
			remainingBytes: overflowCount > 0 ? await this.#store.getLogicalSize() : usage.bytes,
		};
	}

	/** timestamp が保持期間の境界より前のログを削除し、削除件数を返す */
	#deleteExpired(): Promise<number> {
		const cutoff = getRetentionCutoff(this.#now(), this.#limits);
		return this.#db.transaction('rw', this.#db.logs, async () => {
			const ids = await this.#db.logs.where('timestamp').below(cutoff).primaryKeys();
			await this.#db.logs.bulkDelete(ids);
			return ids.length;
		});
	}

	/** 削除順序の区分ごとに古い順で走査し、超過分を満たすまで削除対象を選ぶ */
	async #selectOverflow(selection: OverflowSelection): Promise<void> {
		const takeUntilSatisfied = (record: StoredLogRecord) => {
			selection.take(record);
		};
		for (const tier of LEVEL_TIERS) {
			if (selection.isSatisfied()) {
				return;
			}
			await this.#db.logs
				.where('[level+timestamp]')
				.between([tier, Dexie.minKey], [tier, Dexie.maxKey])
				.filter((record) => getRotationTier(record) === tier)
				.until(() => selection.isSatisfied())
				.each(takeUntilSatisfied);
		}
		if (selection.isSatisfied()) {
			return;
		}
		// FATAL とセキュリティ関連ログはレベルをまたいで古い順に削除する
		await this.#db.logs
			.orderBy('timestamp')
			.filter((record) => getRotationTier(record) === 'PROTECTED')
			.until(() => selection.isSatisfied())
			.each(takeUntilSatisfied);
	}
}
