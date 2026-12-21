import { describe, expect, it } from 'vitest';
import { isTerminalOperationStatus } from '@/src/operations/operation-record-manager';
import {
	canTransitionOperation,
	OPERATION_STATE_TRANSITIONS,
} from '@/src/operations/operation-state-machine';
import { OPERATION_STATUSES } from '@/src/schemas/enums';

describe('operation-state-machine', () => {
	it('要件 7.4 のすべての状態に遷移先が定義されている', () => {
		expect(Object.keys(OPERATION_STATE_TRANSITIONS)).toEqual([...OPERATION_STATUSES]);
	});

	it('終了状態からはどこへも遷移できない', () => {
		for (const from of OPERATION_STATUSES.filter(isTerminalOperationStatus)) {
			for (const to of OPERATION_STATUSES) {
				expect(canTransitionOperation(from, to)).toBe(false);
			}
		}
	});

	it('処理中の状態からは処理失敗・処理中断へ遷移できる', () => {
		for (const from of OPERATION_STATUSES.filter((status) => !isTerminalOperationStatus(status))) {
			expect(canTransitionOperation(from, 'FAILED')).toBe(true);
			expect(canTransitionOperation(from, 'INTERRUPTED')).toBe(true);
		}
	});

	it('7.3 の処理フローの順に進められる', () => {
		const authorizedPath = [
			'DETECTED',
			'BLOCKED_PENDING',
			'RESOLVING',
			'EVALUATING',
			'AUTH_REQUIRED',
			'AUTHENTICATING',
			'AUTHORIZED',
			'EXECUTING',
			'VERIFYING',
			'COMPLETED',
		] as const;
		for (let i = 1; i < authorizedPath.length; i++) {
			expect(canTransitionOperation(authorizedPath[i - 1]!, authorizedPath[i]!)).toBe(true);
		}
		// 非保護の操作は判定後に認証なしで実行できる
		expect(canTransitionOperation('EVALUATING', 'EXECUTING')).toBe(true);
	});

	it('認証許可なしに実行へ進めず、結果確認を飛ばして完了にできない', () => {
		expect(canTransitionOperation('AUTH_REQUIRED', 'EXECUTING')).toBe(false);
		expect(canTransitionOperation('AUTHENTICATING', 'EXECUTING')).toBe(false);
		expect(canTransitionOperation('AUTH_REQUIRED', 'AUTHORIZED')).toBe(false);
		expect(canTransitionOperation('EXECUTING', 'COMPLETED')).toBe(false);
		expect(canTransitionOperation('EVALUATING', 'COMPLETED')).toBe(false);
		expect(canTransitionOperation('DETECTED', 'EVALUATING')).toBe(false);
	});
});
