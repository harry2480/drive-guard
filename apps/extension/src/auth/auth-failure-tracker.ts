import { getWaitDurationMs } from '@/src/auth/auth-rate-limit-policy';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { AuthFailureState, RateLimitedAuthMethod } from '@/src/schemas/auth-failure-state';
import type { DataStore } from '@/src/storage/data-store';

/**
 * 認証失敗回数と待機時間の管理（要件 FR-016、14.3、AC-031）。
 *
 * - 連続失敗回数と待機の終了時刻を IndexedDB に永続化し、ブラウザ再起動で解除されないようにする
 * - 回数の更新は1つのトランザクションで読み書きし、同時に失敗しても回数を取りこぼさない
 * - 保存データの不正・ストレージ障害は reject する。呼び出し側は reject を認証失敗として扱う（Fail Closed）
 * - 連続失敗・待機時間の適用・待機中の拒否・回数のリセットを共通 Logger に記録する（要件 FR-030）
 * - 時刻は `now` で注入する。端末の時刻が最後の失敗より前に戻った場合は、待機をその時点から数え直す
 *   （時刻を戻して待機を解除させない・解除できない待機を残さない）
 */

const TABLE = 'authFailureStates';
const METHOD: RateLimitedAuthMethod = 'password';

export const AUTH_FAILURE_EVENTS = {
	consecutiveFailure: 'auth.consecutive_failure',
	rateLimitApplied: 'auth.rate_limit_applied',
	rateLimited: 'auth.rate_limited',
	reset: 'auth.failure_reset',
	stateError: 'auth.failure_state_error',
} as const;

export type AuthRateLimitStatus =
	| { readonly status: 'ALLOWED'; readonly consecutiveFailures: number }
	| {
			readonly status: 'RATE_LIMITED';
			readonly errorCode: 'AUTH_RATE_LIMITED';
			readonly consecutiveFailures: number;
			/** 待機の終了時刻（ISO 8601） */
			readonly lockedUntil: string;
			/** 残りの待機時間（ミリ秒） */
			readonly retryAfterMs: number;
	  };

export type AuthFailureTracker = {
	/** 現在、認証を試行できるかを返す。待機中なら RATE_LIMITED を返し、ログに記録する */
	check(trace?: TraceContext | null): Promise<AuthRateLimitStatus>;
	/** 認証失敗を1回記録し、必要なら待機時間を適用する。記録後の状態を返す */
	recordFailure(trace?: TraceContext | null): Promise<AuthRateLimitStatus>;
	/** 認証成功を記録し、連続失敗回数をリセットする */
	recordSuccess(trace?: TraceContext | null): Promise<void>;
};

export type AuthFailureTrackerDependencies = {
	readonly dataStore: DataStore;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
};

const toTimestamp = (epochMs: number) => new Date(epochMs).toISOString();

const toStatus = (state: AuthFailureState | undefined, nowMs: number): AuthRateLimitStatus => {
	const consecutiveFailures = state?.consecutiveFailures ?? 0;
	if (state?.lockedUntil == null) {
		return { status: 'ALLOWED', consecutiveFailures };
	}
	const retryAfterMs = Date.parse(state.lockedUntil) - nowMs;
	if (retryAfterMs <= 0) {
		return { status: 'ALLOWED', consecutiveFailures };
	}
	return {
		status: 'RATE_LIMITED',
		errorCode: 'AUTH_RATE_LIMITED',
		consecutiveFailures,
		lockedUntil: state.lockedUntil,
		retryAfterMs,
	};
};

/** 端末の時刻が最後の失敗より前に戻っている場合、待機を現在時刻から数え直した状態を返す */
const reanchorIfClockMovedBack = (
	state: AuthFailureState,
	nowMs: number,
): AuthFailureState | undefined => {
	if (state.lockedUntil === null || state.lastFailedAt === null) {
		return undefined;
	}
	if (nowMs >= Date.parse(state.lastFailedAt)) {
		return undefined;
	}
	const timestamp = toTimestamp(nowMs);
	return {
		...state,
		lastFailedAt: timestamp,
		lockedUntil: toTimestamp(nowMs + getWaitDurationMs(state.consecutiveFailures)),
		updatedAt: timestamp,
	};
};

const retryAfterSeconds = (status: Extract<AuthRateLimitStatus, { status: 'RATE_LIMITED' }>) =>
	Math.ceil(status.retryAfterMs / 1000);

export const createAuthFailureTracker = ({
	dataStore,
	logger,
	now,
}: AuthFailureTrackerDependencies): AuthFailureTracker => {
	/** 状態の読み書きに失敗したことを記録してから、例外をそのまま投げ直す */
	const failWithError = async (
		error: unknown,
		message: string,
		trace: TraceContext | null | undefined,
	): Promise<never> => {
		await logger.log({
			level: 'ERROR',
			category: 'AUTH',
			event: AUTH_FAILURE_EVENTS.stateError,
			message,
			result: 'FAILURE',
			error,
			errorCode: 'AUTH_VERIFICATION_FAILED',
			trace,
			context: { method: METHOD },
		});
		throw error;
	};

	const check = async (trace?: TraceContext | null): Promise<AuthRateLimitStatus> => {
		const nowMs = now();
		let status: AuthRateLimitStatus;
		try {
			status = await dataStore.transaction(
				[TABLE],
				async (tables) => {
					const stored = await tables.authFailureStates.get(METHOD);
					const reanchored =
						stored === undefined ? undefined : reanchorIfClockMovedBack(stored, nowMs);
					if (reanchored !== undefined) {
						await tables.authFailureStates.put(reanchored);
					}
					return toStatus(reanchored ?? stored, nowMs);
				},
				trace,
			);
		} catch (error) {
			return failWithError(error, '認証失敗回数を読み込めませんでした', trace);
		}

		if (status.status === 'RATE_LIMITED') {
			await logger.log({
				level: 'WARN',
				category: 'AUTH',
				event: AUTH_FAILURE_EVENTS.rateLimited,
				message: '待機時間中のため認証を受け付けませんでした',
				result: 'FAILURE',
				errorCode: 'AUTH_RATE_LIMITED',
				trace,
				context: {
					method: METHOD,
					consecutiveFailures: status.consecutiveFailures,
					retryAfterSeconds: retryAfterSeconds(status),
					lockedUntil: status.lockedUntil,
				},
			});
		}
		return status;
	};

	const recordFailure = async (trace?: TraceContext | null): Promise<AuthRateLimitStatus> => {
		const nowMs = now();
		const timestamp = toTimestamp(nowMs);
		let state: AuthFailureState;
		try {
			state = await dataStore.transaction(
				[TABLE],
				async (tables) => {
					const stored = await tables.authFailureStates.get(METHOD);
					const consecutiveFailures = (stored?.consecutiveFailures ?? 0) + 1;
					const waitMs = getWaitDurationMs(consecutiveFailures);
					const next: AuthFailureState = {
						method: METHOD,
						consecutiveFailures,
						lastFailedAt: timestamp,
						lockedUntil: waitMs > 0 ? toTimestamp(nowMs + waitMs) : null,
						updatedAt: timestamp,
					};
					await tables.authFailureStates.put(next);
					return next;
				},
				trace,
			);
		} catch (error) {
			return failWithError(error, '認証失敗回数を記録できませんでした', trace);
		}

		await logger.log({
			level: 'WARN',
			category: 'AUTH',
			event: AUTH_FAILURE_EVENTS.consecutiveFailure,
			message: `認証に連続で${state.consecutiveFailures}回失敗しました`,
			result: 'FAILURE',
			errorCode: 'AUTH_FAILED',
			trace,
			context: { method: METHOD, consecutiveFailures: state.consecutiveFailures },
		});

		const status = toStatus(state, nowMs);
		if (status.status === 'RATE_LIMITED') {
			await logger.log({
				level: 'WARN',
				category: 'AUTH',
				event: AUTH_FAILURE_EVENTS.rateLimitApplied,
				message: `連続失敗のため${retryAfterSeconds(status)}秒の待機時間を適用しました`,
				result: 'FAILURE',
				errorCode: 'AUTH_RATE_LIMITED',
				trace,
				context: {
					method: METHOD,
					consecutiveFailures: status.consecutiveFailures,
					waitSeconds: retryAfterSeconds(status),
					lockedUntil: status.lockedUntil,
				},
			});
		}
		return status;
	};

	const recordSuccess = async (trace?: TraceContext | null): Promise<void> => {
		const timestamp = toTimestamp(now());
		let previousFailures: number;
		try {
			previousFailures = await dataStore.transaction(
				[TABLE],
				async (tables) => {
					const stored = await tables.authFailureStates.get(METHOD);
					if (
						stored === undefined ||
						(stored.consecutiveFailures === 0 && stored.lockedUntil === null)
					) {
						return 0;
					}
					await tables.authFailureStates.put({
						method: METHOD,
						consecutiveFailures: 0,
						lastFailedAt: null,
						lockedUntil: null,
						updatedAt: timestamp,
					});
					return stored.consecutiveFailures;
				},
				trace,
			);
		} catch (error) {
			return failWithError(error, '認証失敗回数をリセットできませんでした', trace);
		}

		if (previousFailures > 0) {
			await logger.log({
				level: 'INFO',
				category: 'AUTH',
				event: AUTH_FAILURE_EVENTS.reset,
				message: '認証に成功したため連続失敗回数をリセットしました',
				result: 'SUCCESS',
				trace,
				context: { method: METHOD, previousFailures },
			});
		}
	};

	return { check, recordFailure, recordSuccess };
};
