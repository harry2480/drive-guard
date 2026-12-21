import type { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import {
	DEFAULT_LOG_ROTATION_LIMITS,
	isNearCapacity,
	type LogRotationLimits,
} from '@/src/logging/log-rotation-policy';
import type { LogSink } from '@/src/logging/log-sink';
import type { LogEntry } from '@/src/schemas/log-entry';

/** 何件書き込むごとに使用量を確認するか */
const DEFAULT_CAPACITY_CHECK_INTERVAL_WRITES = 100;

export type NearCapacityRotationSinkDependencies = {
	/** 実際の保存先 */
	readonly sink: LogSink;
	/** 件数・論理容量の取得に使う */
	readonly usage: Pick<IndexedDbLogStore, 'count' | 'getLogicalSize'>;
	/** 上限接近時に実行するローテーション */
	readonly rotate: () => Promise<unknown>;
	/** 使用量の確認やローテーションに失敗したときの通知先（握りつぶさない） */
	readonly onError: (error: unknown) => void;
	readonly limits?: LogRotationLimits;
	readonly checkIntervalWrites?: number;
};

/**
 * 書き込み件数が一定数に達するごとに使用量を確認し、上限に近づいていればローテーションを実行する
 * LogSink（要件 FR-036「容量上限接近時」）。
 *
 * ログの書き込みを遅らせないよう、確認とローテーションは書き込みの完了を待たずに行う。
 * 確認中に次の確認時期が来ても重ねて実行しない。
 */
export class NearCapacityRotationSink implements LogSink {
	readonly #sink: LogSink;
	readonly #usage: NearCapacityRotationSinkDependencies['usage'];
	readonly #rotate: () => Promise<unknown>;
	readonly #onError: (error: unknown) => void;
	readonly #limits: LogRotationLimits;
	readonly #checkIntervalWrites: number;
	#writesSinceCheck = 0;
	#checking: Promise<void> | null = null;

	constructor(deps: NearCapacityRotationSinkDependencies) {
		this.#sink = deps.sink;
		this.#usage = deps.usage;
		this.#rotate = deps.rotate;
		this.#onError = deps.onError;
		this.#limits = deps.limits ?? DEFAULT_LOG_ROTATION_LIMITS;
		this.#checkIntervalWrites = deps.checkIntervalWrites ?? DEFAULT_CAPACITY_CHECK_INTERVAL_WRITES;
	}

	async write(entry: LogEntry): Promise<void> {
		await this.#sink.write(entry);
		this.#writesSinceCheck += 1;
		if (this.#writesSinceCheck >= this.#checkIntervalWrites && this.#checking === null) {
			this.#writesSinceCheck = 0;
			this.#checking = this.#checkCapacity()
				.catch(this.#onError)
				.finally(() => {
					this.#checking = null;
				});
		}
	}

	/** 実行中の確認（とローテーション）の完了を待つ。主にテストで使う */
	async settled(): Promise<void> {
		await this.#checking;
	}

	async #checkCapacity(): Promise<void> {
		const usage = {
			count: await this.#usage.count(),
			bytes: await this.#usage.getLogicalSize(),
		};
		if (isNearCapacity(usage, this.#limits)) {
			await this.#rotate();
		}
	}
}
