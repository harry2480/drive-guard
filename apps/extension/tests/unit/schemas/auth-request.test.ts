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

	it('保護対象を含むのに適用ルールが無い認証要求は拒否する', () => {
		expect(AuthRequestViewSchema.safeParse(authRequestView({ rules: [] })).success).toBe(false);
	});

	describe('所属フォルダを読み取れない画面からの削除（要件 10.4）', () => {
		const possiblyOnly = () =>
			authRequestView({
				totalCount: 1,
				protectedCount: 0,
				possiblyProtectedCount: 1,
				targets: [
					{
						resourceId: 'file-1',
						name: 'メモ.txt',
						resourceType: 'file',
						protected: false,
						possiblyProtected: true,
					},
				],
				rules: [],
				affectedProtectedResources: [],
			});

		it('保護対象の可能性がある対象だけなら適用ルールが無くても受け付ける', () => {
			expect(AuthRequestViewSchema.safeParse(possiblyOnly()).success).toBe(true);
		});

		it('保護対象の可能性がある件数が対象一覧と食い違う場合は拒否する', () => {
			expect(
				AuthRequestViewSchema.safeParse({ ...possiblyOnly(), possiblyProtectedCount: 0 }).success,
			).toBe(false);
		});

		it('保護対象も保護対象の可能性がある対象も含まない認証要求は拒否する', () => {
			const view = possiblyOnly();
			expect(
				AuthRequestViewSchema.safeParse({
					...view,
					possiblyProtectedCount: 0,
					targets: view.targets.map((target) => ({ ...target, possiblyProtected: false })),
				}).success,
			).toBe(false);
		});

		it('保護対象と保護対象の可能性ありを同じ対象に同時に指定した場合は拒否する', () => {
			expect(
				AuthRequestViewSchema.safeParse(
					authRequestView({
						possiblyProtectedCount: 1,
						targets: authRequestView().targets.map((target) => ({
							...target,
							possiblyProtected: target.protected,
						})),
					}),
				).success,
			).toBe(false);
		});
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
