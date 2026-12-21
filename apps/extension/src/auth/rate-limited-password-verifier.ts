import type { AuthFailureTracker } from '@/src/auth/auth-failure-tracker';
import type {
	PasswordAuthenticator,
	PasswordVerifyResult,
} from '@/src/auth/password-authenticator';
import type { TraceContext } from '@/src/logging/trace-context';

/**
 * 失敗回数の制限付きでパスワードを検証する（要件 FR-016、AC-031）。
 *
 * - 待機時間中はパスワードを照合せずに AUTH_RATE_LIMITED を返す
 * - 照合に失敗した場合は連続失敗回数を加算する。未登録（NOT_REGISTERED）は推測の試行ではないため加算しない
 * - 照合に成功した場合は連続失敗回数をリセットする
 * - 照合・失敗回数の読み書きで reject した場合はそのまま reject する。呼び出し側は認証失敗として扱う（Fail Closed）
 */

export type RateLimitedPasswordVerifyResult =
	| PasswordVerifyResult
	| {
			readonly status: 'RATE_LIMITED';
			readonly errorCode: 'AUTH_RATE_LIMITED';
			/** 待機の終了時刻（ISO 8601） */
			readonly lockedUntil: string;
			/** 残りの待機時間（ミリ秒） */
			readonly retryAfterMs: number;
	  };

export type RateLimitedPasswordVerifier = {
	verify(password: unknown, trace?: TraceContext | null): Promise<RateLimitedPasswordVerifyResult>;
};

export type RateLimitedPasswordVerifierDependencies = {
	readonly authenticator: Pick<PasswordAuthenticator, 'verify'>;
	readonly tracker: AuthFailureTracker;
};

export const createRateLimitedPasswordVerifier = ({
	authenticator,
	tracker,
}: RateLimitedPasswordVerifierDependencies): RateLimitedPasswordVerifier => ({
	verify: async (password, trace) => {
		const status = await tracker.check(trace);
		if (status.status === 'RATE_LIMITED') {
			return {
				status: 'RATE_LIMITED',
				errorCode: status.errorCode,
				lockedUntil: status.lockedUntil,
				retryAfterMs: status.retryAfterMs,
			};
		}

		const result = await authenticator.verify(password, trace);
		if (result.status === 'SUCCESS') {
			await tracker.recordSuccess(trace);
		} else if (result.reason !== 'NOT_REGISTERED') {
			await tracker.recordFailure(trace);
		}
		return result;
	},
});
