import { z } from 'zod';
import { TimestampSchema } from '@/src/schemas/common';

/** 失敗回数を管理する認証方式。待機時間の対象はパスワード認証のみ（要件 FR-016） */
const RateLimitedAuthMethodSchema = z.literal('password');
export type RateLimitedAuthMethod = z.infer<typeof RateLimitedAuthMethodSchema>;

/**
 * 認証失敗回数と待機状態（要件 FR-016、12.1）。認証方式ごとに1件だけ保存する。
 * ブラウザを再起動しても待機状態が解除されないよう IndexedDB に永続化する。
 */
export const AuthFailureStateSchema = z.object({
	method: RateLimitedAuthMethodSchema,
	/** 連続失敗回数。認証成功で 0 に戻す */
	consecutiveFailures: z.number().int().nonnegative(),
	/** 最後に失敗した時刻 */
	lastFailedAt: TimestampSchema.nullable(),
	/** 待機時間の終了時刻。待機時間がない場合は null */
	lockedUntil: TimestampSchema.nullable(),
	updatedAt: TimestampSchema,
});
export type AuthFailureState = z.infer<typeof AuthFailureStateSchema>;
