import { AppError } from '@/src/errors/app-error';
import { EmergencyLogBuffer } from '@/src/logging/emergency-log-buffer';
import type { LogSink } from '@/src/logging/log-sink';
import { sanitizeErrorMessage, sanitizeStackTrace, sanitizeText } from '@/src/logging/sanitize';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';

/**
 * ログ保存失敗時の制御（要件 FR-044、AC-044・AC-068）。
 *
 * 永続化用の LogSink（IndexedDbLogStore 等）を包み、保存に失敗したときに次を行う。
 * 1. サニタイズ済みのログを緊急ログバッファ（メモリ）に保持する
 * 2. ストレージの容量・利用可能性を確認し、必要ならローテーションを実行する
 * 3. 最大3回まで再保存を試みる
 * 4. 復旧できなければ、拡張機能状態を DEGRADED または ERROR にするためのイベントを発行し、reject する
 *
 * 復旧できなかったログは reject で呼び出し元に伝える（Fail Closed）。
 * 必須ログ（認証、許可発行、許可消費）の永続化可否は `recordRequiredLog` で判定する。
 *
 * 無限再帰の防止（AC-068）: この LogSink は Logger を呼ばない。イベントは保存状態が変化したときだけ
 * 発行するため、イベントの受信側がログを記録して再び失敗しても、イベントの連鎖は状態の数で止まる。
 */

/** 再保存の最大試行回数（要件 FR-044） */
export const MAX_LOG_PERSIST_RETRIES = 3;

/** ログ永続化の状態。DEGRADED・ERROR は拡張機能状態（要件 13.3）に対応する */
export type LogPersistenceHealth = 'HEALTHY' | 'DEGRADED' | 'ERROR';

/** 復旧できなかった理由 */
export type LogPersistenceFailureReason =
	/** ストレージを利用できない（容量確認の失敗を含む） */
	| 'STORAGE_UNAVAILABLE'
	/** 再保存を上限回数まで試みても失敗した */
	| 'RETRY_EXHAUSTED'
	/** 緊急ログバッファの上限を超え、ログを破棄した */
	| 'BUFFER_OVERFLOW';

export type LogPersistenceStatus = {
	readonly health: LogPersistenceHealth;
	/** 緊急ログバッファに保持している件数 */
	readonly bufferedCount: number;
	/** 緊急ログバッファに保持しているログのシリアライズ済みバイト数 */
	readonly bufferedBytes: number;
	/** 緊急ログバッファの上限超過で破棄したログの累計件数 */
	readonly droppedCount: number;
	/** 直近の復旧できなかった理由。復旧後も診断のため保持する */
	readonly lastFailureReason: LogPersistenceFailureReason | null;
	/** 直近の復旧できなかった時刻（エポックミリ秒） */
	readonly lastFailureAt: number | null;
	/** ローテーションが失敗した累計回数 */
	readonly rotationFailureCount: number;
	/** イベント受信側が例外を投げた累計回数 */
	readonly notificationFailureCount: number;
};

export type LogPersistenceEvent =
	| {
			/** 重大な異常。拡張機能状態を extensionState に変更する */
			readonly type: 'LOG_PERSISTENCE_FAILED';
			readonly extensionState: 'DEGRADED' | 'ERROR';
			readonly errorCode: 'LOG_PERSIST_FAILED';
			readonly reason: LogPersistenceFailureReason;
			readonly status: LogPersistenceStatus;
	  }
	| {
			/** 緊急ログバッファの内容をすべて永続化でき、復旧した */
			readonly type: 'LOG_PERSISTENCE_RECOVERED';
			readonly status: LogPersistenceStatus;
	  };

/** ストレージの確認結果 */
export type LogStorageCheckResult = {
	/** ストレージを利用できるか */
	readonly available: boolean;
	/** 容量・件数の上限に達しており、ローテーションが必要か */
	readonly rotationRequired: boolean;
};

export type ResilientLogSinkDependencies = {
	/** 永続化先 */
	readonly primary: LogSink;
	/** 拡張機能状態の変更や通知を担う受信側 */
	readonly onEvent: (event: LogPersistenceEvent) => void;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** ストレージの容量・利用可能性を確認する。省略時は確認せず再保存する */
	readonly checkStorage?: () => Promise<LogStorageCheckResult>;
	/** ログローテーション（#27）。省略時はローテーションしない */
	readonly rotate?: () => Promise<void>;
	/** 緊急ログバッファ。省略時は要件の上限（1,000件・1MB）で生成する */
	readonly buffer?: EmergencyLogBuffer;
	/** 再保存の最大試行回数。省略時は 3 */
	readonly maxRetries?: number;
};

/** 保存前に Zod で検証し、自由記述のフィールドを再度サニタイズする（緊急バッファにも安全な値だけを置く） */
const toSanitizedEntry = (entry: LogEntry): LogEntry => {
	const parsed = LogEntrySchema.safeParse(entry);
	if (!parsed.success) {
		// 値には機密情報が含まれうるため、不正なフィールド名だけを含める
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError('LOG_PERSIST_FAILED', `Invalid log entry: ${paths.join(', ')}`);
	}
	const data = parsed.data;
	return {
		...data,
		message: sanitizeText(data.message),
		errorMessage: data.errorMessage === null ? null : sanitizeErrorMessage(data.errorMessage),
		stackTrace: data.stackTrace === null ? null : sanitizeStackTrace(data.stackTrace),
	};
};

export class ResilientLogSink implements LogSink {
	readonly #primary: LogSink;
	readonly #onEvent: (event: LogPersistenceEvent) => void;
	readonly #now: () => number;
	readonly #checkStorage: (() => Promise<LogStorageCheckResult>) | undefined;
	readonly #rotate: (() => Promise<void>) | undefined;
	readonly #buffer: EmergencyLogBuffer;
	readonly #maxRetries: number;

	#health: LogPersistenceHealth = 'HEALTHY';
	#lastFailureReason: LogPersistenceFailureReason | null = null;
	#lastFailureAt: number | null = null;
	#rotationFailureCount = 0;
	#notificationFailureCount = 0;
	#flushing = false;

	constructor(deps: ResilientLogSinkDependencies) {
		this.#primary = deps.primary;
		this.#onEvent = deps.onEvent;
		this.#now = deps.now;
		this.#checkStorage = deps.checkStorage;
		this.#rotate = deps.rotate;
		this.#buffer = deps.buffer ?? new EmergencyLogBuffer();
		this.#maxRetries = deps.maxRetries ?? MAX_LOG_PERSIST_RETRIES;
	}

	async write(entry: LogEntry): Promise<void> {
		const sanitized = toSanitizedEntry(entry);
		try {
			await this.#primary.write(sanitized);
		} catch (error) {
			await this.#recover(sanitized, error);
			return;
		}
		await this.#flushBuffer();
	}

	/** 現在のログ永続化の状態 */
	getStatus(): LogPersistenceStatus {
		return {
			health: this.#health,
			bufferedCount: this.#buffer.size,
			bufferedBytes: this.#buffer.totalBytes,
			droppedCount: this.#buffer.droppedCount,
			lastFailureReason: this.#lastFailureReason,
			lastFailureAt: this.#lastFailureAt,
			rotationFailureCount: this.#rotationFailureCount,
			notificationFailureCount: this.#notificationFailureCount,
		};
	}

	/** 緊急ログバッファに保持しているログ（古い順）。診断・エクスポート用 */
	getEmergencyEntries(): readonly LogEntry[] {
		return this.#buffer.entries;
	}

	/** 保存失敗後の制御。再保存に成功すれば resolve、復旧できなければ reject する */
	async #recover(entry: LogEntry, firstError: unknown): Promise<void> {
		const droppedBefore = this.#buffer.droppedCount;
		this.#buffer.push(entry);

		let lastError = firstError;
		const storage = await this.#inspectStorage();
		if (storage.available) {
			if (storage.rotationRequired) {
				await this.#rotateSafely();
			}
			for (let attempt = 0; attempt < this.#maxRetries; attempt += 1) {
				try {
					await this.#primary.write(entry);
				} catch (error) {
					lastError = error;
					continue;
				}
				this.#buffer.remove(entry.id);
				await this.#flushBuffer();
				return;
			}
		} else if (storage.error !== undefined) {
			lastError = storage.error;
		}

		const reason: LogPersistenceFailureReason = !storage.available
			? 'STORAGE_UNAVAILABLE'
			: this.#buffer.droppedCount > droppedBefore
				? 'BUFFER_OVERFLOW'
				: 'RETRY_EXHAUSTED';
		this.#markFailed(reason);
		throw new AppError('LOG_PERSIST_FAILED', `Failed to persist log entry (${reason})`, {
			cause: lastError,
		});
	}

	/** 容量確認。確認自体が失敗した場合は利用不可として扱う（Fail Closed） */
	async #inspectStorage(): Promise<LogStorageCheckResult & { readonly error?: unknown }> {
		if (this.#checkStorage === undefined) {
			return { available: true, rotationRequired: false };
		}
		try {
			return await this.#checkStorage();
		} catch (error) {
			return { available: false, rotationRequired: false, error };
		}
	}

	/** ローテーションの失敗は再保存の妨げにしない。失敗回数は状態として公開する */
	async #rotateSafely(): Promise<void> {
		if (this.#rotate === undefined) {
			return;
		}
		try {
			await this.#rotate();
		} catch {
			// Logger を呼ぶと再帰するため、ログではなく状態として記録する（AC-068）
			this.#rotationFailureCount += 1;
		}
	}

	/** 緊急ログバッファの内容を古い順に再保存する。失敗したら残りを保持したまま止める */
	async #flushBuffer(): Promise<void> {
		if (this.#flushing) {
			return;
		}
		this.#flushing = true;
		try {
			for (const buffered of this.#buffer.entries) {
				try {
					await this.#primary.write(buffered);
				} catch {
					// 次の保存成功時に再試行する。失敗は保持件数として状態に残る
					return;
				}
				this.#buffer.remove(buffered.id);
			}
		} finally {
			this.#flushing = false;
		}
		if (this.#buffer.size === 0 && this.#health !== 'HEALTHY') {
			this.#health = 'HEALTHY';
			this.#emit({ type: 'LOG_PERSISTENCE_RECOVERED', status: this.getStatus() });
		}
	}

	#markFailed(reason: LogPersistenceFailureReason): void {
		this.#lastFailureReason = reason;
		this.#lastFailureAt = this.#now();
		const next: LogPersistenceHealth = reason === 'RETRY_EXHAUSTED' ? 'DEGRADED' : 'ERROR';
		// ERROR から DEGRADED には戻さない。状態が変わったときだけ通知する（連続通知と再帰の抑制）
		if (this.#health === next || this.#health === 'ERROR') {
			return;
		}
		this.#health = next;
		this.#emit({
			type: 'LOG_PERSISTENCE_FAILED',
			extensionState: next,
			errorCode: 'LOG_PERSIST_FAILED',
			reason,
			status: this.getStatus(),
		});
	}

	#emit(event: LogPersistenceEvent): void {
		try {
			this.#onEvent(event);
		} catch {
			// 受信側の例外をログに記録すると再帰しうるため、状態として記録する（AC-068）
			this.#notificationFailureCount += 1;
		}
	}
}
