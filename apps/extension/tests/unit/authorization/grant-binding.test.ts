import {
	findBindingMismatches,
	type GrantBinding,
	GrantBindingSchema,
	normalizeResourceIds,
} from '@/src/authorization/grant-binding';
import { describe, expect, it } from 'vitest';

const binding: GrantBinding = {
	accountId: 'account-1',
	resourceIds: ['file-b', 'file-a'],
	operation: 'TRASH',
	tabId: 7,
	documentId: 'document-1',
	operationId: '00000000-0000-4000-8000-000000000001',
	targetSnapshotHash: 'hash-1',
	policyRevision: 3,
};

describe('GrantBindingSchema', () => {
	it('正しい文脈を受け付ける', () => {
		expect(GrantBindingSchema.safeParse(binding).success).toBe(true);
	});

	it.each([
		['accountId が空', { accountId: '' }],
		['resourceIds が空', { resourceIds: [] }],
		['未知の操作種別', { operation: 'UNKNOWN' }],
		['負のタブID', { tabId: -1 }],
		['UUID でない操作識別子', { operationId: 'op-1' }],
		['小数のリビジョン', { policyRevision: 1.5 }],
	])('%s は拒否する', (_label, patch) => {
		expect(GrantBindingSchema.safeParse({ ...binding, ...patch }).success).toBe(false);
	});
});

describe('normalizeResourceIds', () => {
	it('重複を除いて昇順に並べる', () => {
		expect(normalizeResourceIds(['b', 'a', 'b'])).toEqual(['a', 'b']);
	});
});

describe('findBindingMismatches', () => {
	it('すべて一致すれば空を返す（リソースID集合は順序と重複を無視する）', () => {
		expect(
			findBindingMismatches(binding, { ...binding, resourceIds: ['file-a', 'file-b', 'file-a'] }),
		).toEqual([]);
	});

	it('一致しない項目をすべて返す', () => {
		const requested: GrantBinding = {
			accountId: 'account-2',
			resourceIds: ['file-a'],
			operation: 'PERMANENT_DELETE',
			tabId: 8,
			documentId: 'document-2',
			operationId: '00000000-0000-4000-8000-000000000002',
			targetSnapshotHash: 'hash-2',
			policyRevision: 4,
		};
		expect(findBindingMismatches(binding, requested).sort()).toEqual(
			[
				'accountId',
				'documentId',
				'operation',
				'operationId',
				'policyRevision',
				'resourceIds',
				'tabId',
				'targetSnapshotHash',
			].sort(),
		);
	});

	it('リソースID集合の要素が異なれば不一致とする', () => {
		expect(
			findBindingMismatches(binding, { ...binding, resourceIds: ['file-a', 'file-c'] }),
		).toEqual(['resourceIds']);
	});
});
