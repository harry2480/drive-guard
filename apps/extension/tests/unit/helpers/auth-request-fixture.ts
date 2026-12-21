import type { AuthRequestGateway } from '@/src/operations/auth-request-gateway';
import type { AuthCancelReason, AuthRequestView } from '@/src/schemas/auth-request';
import { vi } from 'vitest';

export const REQUEST_ID = '00000000-0000-4000-8000-000000000001';
export const RULE_ID = '00000000-0000-4000-8000-000000000101';

/** 追加認証画面に表示する認証要求。テストデータに実在のアカウント情報を含めない */
export function authRequestView(overrides: Partial<AuthRequestView> = {}): AuthRequestView {
	return {
		requestId: REQUEST_ID,
		operation: 'TRASH',
		account: { accountId: 'account-1', email: 'user@example.com' },
		drive: { kind: 'MY_DRIVE', name: null },
		totalCount: 2,
		protectedCount: 1,
		possiblyProtectedCount: 0,
		targets: [
			{
				resourceId: 'folder-1',
				name: 'プロジェクト資料',
				resourceType: 'folder',
				protected: true,
				possiblyProtected: false,
			},
			{
				resourceId: 'file-1',
				name: 'メモ.txt',
				resourceType: 'file',
				protected: false,
				possiblyProtected: false,
			},
		],
		rules: [
			{
				ruleId: RULE_ID,
				resourceId: 'protected-file',
				displayName: '契約書.pdf',
				resourceType: 'file',
				protectionMode: 'self',
				basis: 'DESCENDANT',
			},
		],
		affectedProtectedResources: [
			{ resourceId: 'protected-file', displayName: '契約書.pdf', resourceType: 'file' },
		],
		authMethod: 'password',
		...overrides,
	};
}

/** 応答を差し替えられる認証要求ゲートウェイのフェイク */
export function createFakeAuthRequestGateway(
	options: {
		load?: () => Promise<unknown>;
		submitPassword?: (password: string) => Promise<unknown>;
		cancel?: (reason: AuthCancelReason) => Promise<void>;
	} = {},
) {
	return {
		load: vi.fn<AuthRequestGateway['load']>(
			options.load ?? (() => Promise.resolve(authRequestView())),
		),
		submitPassword: vi.fn<AuthRequestGateway['submitPassword']>(
			options.submitPassword ?? (() => Promise.resolve({ status: 'AUTHORIZED' })),
		),
		cancel: vi.fn<AuthRequestGateway['cancel']>(options.cancel ?? (() => Promise.resolve())),
	} satisfies AuthRequestGateway;
}
