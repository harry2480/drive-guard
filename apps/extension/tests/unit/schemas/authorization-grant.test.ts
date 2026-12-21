import {
	AuthorizationGrantSchema,
	type AuthorizationGrant,
} from '@/src/schemas/authorization-grant';
import { describe, expect, it } from 'vitest';
import { T0, T1, UUID_1, UUID_2 } from './fixtures';

const valid: AuthorizationGrant = {
	id: UUID_1,
	accountId: 'account-1',
	resourceIds: ['file-1'],
	operation: 'TRASH',
	tabId: 12,
	documentId: 'document-1',
	operationId: UUID_2,
	targetSnapshotHash: 'hash-value',
	policyRevision: 3,
	issuedAt: T0,
	expiresAt: T1,
	consumedAt: null,
};

describe('AuthorizationGrantSchema', () => {
	it('正しい認証許可を受け付ける', () => {
		expect(AuthorizationGrantSchema.parse(valid)).toEqual(valid);
	});

	it('対象リソースが空の許可を拒否する', () => {
		expect(AuthorizationGrantSchema.safeParse({ ...valid, resourceIds: [] }).success).toBe(false);
	});

	it('expiresAt が issuedAt 以前の許可を拒否する', () => {
		expect(AuthorizationGrantSchema.safeParse({ ...valid, expiresAt: T0 }).success).toBe(false);
		expect(
			AuthorizationGrantSchema.safeParse({ ...valid, issuedAt: T1, expiresAt: T0 }).success,
		).toBe(false);
	});

	it('定義外の操作種別、整数でない tabId・policyRevision を拒否する', () => {
		expect(AuthorizationGrantSchema.safeParse({ ...valid, operation: 'DELETE' }).success).toBe(
			false,
		);
		expect(AuthorizationGrantSchema.safeParse({ ...valid, tabId: 1.5 }).success).toBe(false);
		expect(AuthorizationGrantSchema.safeParse({ ...valid, policyRevision: -1 }).success).toBe(
			false,
		);
	});
});
