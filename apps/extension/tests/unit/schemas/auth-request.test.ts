import { AuthRequestViewSchema, AuthSubmitResultSchema } from '@/src/schemas/auth-request';
import { describe, expect, it } from 'vitest';
import { authRequestView } from '../helpers/auth-request-fixture';

describe('AuthRequestViewSchema', () => {
	it('正しい認証要求を受け付ける', () => {
		expect(AuthRequestViewSchema.safeParse(authRequestView()).success).toBe(true);
	});

	it('対象一覧と全選択件数が食い違う場合は拒否する', () => {
		expect(AuthRequestViewSchema.safeParse(authRequestView({ totalCount: 3 })).success).toBe(false);
	});

	it('保護対象件数が対象一覧と食い違う場合は拒否する', () => {
		expect(AuthRequestViewSchema.safeParse(authRequestView({ protectedCount: 2 })).success).toBe(
			false,
		);
	});

	it('適用ルールが無い認証要求は拒否する', () => {
		expect(AuthRequestViewSchema.safeParse(authRequestView({ rules: [] })).success).toBe(false);
	});

	it('未知のキー（秘密情報の混入など）を含む場合は拒否する', () => {
		expect(
			AuthRequestViewSchema.safeParse({ ...authRequestView(), passwordHash: 'x' }).success,
		).toBe(false);
	});

	it('パスワード以外の認証方式は受け付けない（WebAuthn は #44 で追加する）', () => {
		expect(
			AuthRequestViewSchema.safeParse({ ...authRequestView(), authMethod: 'webauthn' }).success,
		).toBe(false);
	});
});

describe('AuthSubmitResultSchema', () => {
	it.each([
		{ status: 'AUTHORIZED' },
		{ status: 'FAILED', reason: 'MISMATCH' },
		{ status: 'FAILED', reason: 'NOT_REGISTERED' },
		{ status: 'RATE_LIMITED', retryAfterMs: 1000 },
		{ status: 'EXPIRED' },
		{ status: 'ERROR', errorCode: 'AUTH_VERIFICATION_FAILED' },
	])('%o を受け付ける', (value) => {
		expect(AuthSubmitResultSchema.safeParse(value).success).toBe(true);
	});

	it.each([
		{ status: 'AUTHORIZED', grantId: 'x' },
		{ status: 'RATE_LIMITED', retryAfterMs: -1 },
		{ status: 'ERROR', errorCode: 'NOT_A_CODE' },
		{ status: 'SUCCESS' },
		null,
	])('不正な結果 %o を拒否する', (value) => {
		expect(AuthSubmitResultSchema.safeParse(value).success).toBe(false);
	});
});
