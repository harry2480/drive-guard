/**
 * パスワード認証の連続失敗に対する待機時間（要件 FR-016、AC-031）。副作用のない純粋関数。
 *
 * | 連続失敗回数 | 待機時間 |
 * |---|---|
 * | 1〜4回 | なし |
 * | 5回 | 30秒 |
 * | 6回 | 60秒 |
 * | 7回 | 120秒 |
 * | 8回 | 240秒 |
 * | 9回以上 | 300秒 |
 */

const SECOND_MS = 1000;

/** 待機時間を適用し始める連続失敗回数 */
const RATE_LIMIT_THRESHOLD = 5;

/** 連続失敗回数 5〜8 回の待機時間。9 回以上は MAX_WAIT_MS */
const WAIT_MS_BY_FAILURES: Readonly<Record<number, number>> = {
	5: 30 * SECOND_MS,
	6: 60 * SECOND_MS,
	7: 120 * SECOND_MS,
	8: 240 * SECOND_MS,
};

/** 待機時間の上限 */
export const MAX_WAIT_MS = 300 * SECOND_MS;

/**
 * 連続失敗回数に応じた待機時間（ミリ秒）を返す。待機しない場合は 0。
 * 回数が不正な値（負数・非整数・非有限数）の場合は最も長い待機時間を返す（Fail Closed）。
 */
export const getWaitDurationMs = (consecutiveFailures: number): number => {
	if (!Number.isInteger(consecutiveFailures) || consecutiveFailures < 0) {
		return MAX_WAIT_MS;
	}
	if (consecutiveFailures < RATE_LIMIT_THRESHOLD) {
		return 0;
	}
	return WAIT_MS_BY_FAILURES[consecutiveFailures] ?? MAX_WAIT_MS;
};
