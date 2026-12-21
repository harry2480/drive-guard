import type { OperationStatus } from '@/src/schemas/enums';

/**
 * 操作状態（要件 7.4）の状態機械。
 *
 * 操作処理フロー（要件 7.3）は、ここで許可された遷移だけで操作状態を進める。
 * 副作用のない純粋な定義で、遷移の実行（操作記録の更新・ログ）は operation-orchestrator.ts が行う。
 *
 * - 処理中の状態からは、いつでも FAILED（処理失敗）・INTERRUPTED（処理中断）へ遷移できる
 * - 実行（EXECUTING）に進めるのは、非保護と判定した操作（EVALUATING から）と、
 *   認証許可を消費した操作（AUTHORIZED から）だけ
 * - 実行後は必ず VERIFYING（実行結果確認中）を経てから終了状態にする（要件 7.5）
 * - 終了状態（COMPLETED・DENIED・CANCELLED・FAILED・EXPIRED・INTERRUPTED・UNKNOWN）からは遷移しない
 */
export const OPERATION_STATE_TRANSITIONS = {
	DETECTED: ['BLOCKED_PENDING', 'DENIED', 'FAILED', 'INTERRUPTED'],
	BLOCKED_PENDING: ['RESOLVING', 'DENIED', 'CANCELLED', 'FAILED', 'INTERRUPTED'],
	RESOLVING: ['EVALUATING', 'DENIED', 'FAILED', 'INTERRUPTED'],
	EVALUATING: ['EXECUTING', 'AUTH_REQUIRED', 'DENIED', 'FAILED', 'INTERRUPTED'],
	AUTH_REQUIRED: ['AUTHENTICATING', 'DENIED', 'CANCELLED', 'FAILED', 'INTERRUPTED'],
	AUTHENTICATING: ['AUTHORIZED', 'DENIED', 'CANCELLED', 'FAILED', 'INTERRUPTED'],
	AUTHORIZED: ['EXECUTING', 'EXPIRED', 'DENIED', 'CANCELLED', 'FAILED', 'INTERRUPTED'],
	EXECUTING: ['VERIFYING', 'UNKNOWN', 'FAILED', 'INTERRUPTED'],
	VERIFYING: ['COMPLETED', 'CANCELLED', 'UNKNOWN', 'FAILED', 'INTERRUPTED'],
	COMPLETED: [],
	DENIED: [],
	CANCELLED: [],
	FAILED: [],
	EXPIRED: [],
	INTERRUPTED: [],
	UNKNOWN: [],
} as const satisfies Record<OperationStatus, readonly OperationStatus[]>;

/** from から to への遷移が許可されているか */
export const canTransitionOperation = (from: OperationStatus, to: OperationStatus): boolean =>
	(OPERATION_STATE_TRANSITIONS[from] as readonly OperationStatus[]).includes(to);
