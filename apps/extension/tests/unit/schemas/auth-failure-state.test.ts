import { AuthFailureStateSchema } from '@/src/schemas/auth-failure-state';
import { describe, expect, it } from 'vitest';
import { T0, T1 } from './fixtures';

const valid = {
	method: 'password',
	consecutiveFailures: 5,
	lastFailedAt: T0,
	lockedUntil: T1,
	updatedAt: T0,
};

describe('AuthFailureStateSchema', () => {
	it('待機中・待機なしの状態を受け付ける', () => {
		expect(AuthFailureStateSchema.safeParse(valid).success).toBe(true);
		expect(
			AuthFailureStateSchema.safeParse({
				...valid,
				consecutiveFailures: 0,
				lastFailedAt: null,
				lockedUntil: null,
			}).success,
		).toBe(true);
	});

	it('パスワード以外の認証方式・負数や小数の回数・不正な時刻を拒否する', () => {
		expect(AuthFailureStateSchema.safeParse({ ...valid, method: 'webauthn' }).success).toBe(false);
		expect(AuthFailureStateSchema.safeParse({ ...valid, consecutiveFailures: -1 }).success).toBe(
			false,
		);
		expect(AuthFailureStateSchema.safeParse({ ...valid, consecutiveFailures: 1.5 }).success).toBe(
			false,
		);
		expect(AuthFailureStateSchema.safeParse({ ...valid, lockedUntil: 'soon' }).success).toBe(false);
	});
});
