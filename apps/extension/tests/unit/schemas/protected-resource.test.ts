import {
	createProtectedResourceKey,
	ProtectedResourceSchema,
	type ProtectedResource,
} from '@/src/schemas/protected-resource';
import { describe, expect, it } from 'vitest';
import { T0, T1, UUID_1 } from './fixtures';

const valid: ProtectedResource = {
	id: UUID_1,
	accountId: 'account-1',
	resourceId: 'folder-1',
	resourceType: 'folder',
	protectionMode: 'recursive',
	displayName: '経理資料',
	createdAt: T0,
	updatedAt: T1,
	lastVerifiedAt: null,
	verificationStatus: 'unknown',
	ancestorIds: ['root-1'],
	ancestorsComplete: true,
	ancestorsRecordedAt: T1,
};

describe('ProtectedResourceSchema', () => {
	it('正しい保護対象を受け付ける', () => {
		expect(ProtectedResourceSchema.parse(valid)).toEqual(valid);
	});

	it('祖先情報が空・未記録でも受け付ける', () => {
		const result = ProtectedResourceSchema.safeParse({
			...valid,
			ancestorIds: [],
			ancestorsComplete: false,
			ancestorsRecordedAt: null,
		});
		expect(result.success).toBe(true);
	});

	it('必須フィールドの欠落を拒否する', () => {
		const missing: Partial<ProtectedResource> = { ...valid };
		delete missing.ancestorIds;
		expect(ProtectedResourceSchema.safeParse(missing).success).toBe(false);
	});

	it('定義外の resourceType・verificationStatus を拒否する', () => {
		expect(ProtectedResourceSchema.safeParse({ ...valid, resourceType: 'shortcut' }).success).toBe(
			false,
		);
		expect(ProtectedResourceSchema.safeParse({ ...valid, verificationStatus: 'ok' }).success).toBe(
			false,
		);
	});

	it('空の accountId・resourceId と UUID でない id を拒否する', () => {
		expect(ProtectedResourceSchema.safeParse({ ...valid, accountId: '' }).success).toBe(false);
		expect(ProtectedResourceSchema.safeParse({ ...valid, resourceId: '' }).success).toBe(false);
		expect(ProtectedResourceSchema.safeParse({ ...valid, id: 'x' }).success).toBe(false);
	});

	it('ファイルに recursive、共有ドライブに self を指定すると拒否する', () => {
		expect(
			ProtectedResourceSchema.safeParse({
				...valid,
				resourceType: 'file',
				protectionMode: 'recursive',
			}).success,
		).toBe(false);
		expect(
			ProtectedResourceSchema.safeParse({
				...valid,
				resourceType: 'drive',
				protectionMode: 'self',
			}).success,
		).toBe(false);
	});

	it('ファイルの self、共有ドライブの recursive、フォルダの self を受け付ける', () => {
		for (const [resourceType, protectionMode] of [
			['file', 'self'],
			['drive', 'recursive'],
			['folder', 'self'],
		] as const) {
			expect(
				ProtectedResourceSchema.safeParse({ ...valid, resourceType, protectionMode }).success,
			).toBe(true);
		}
	});
});

describe('createProtectedResourceKey', () => {
	it('accountId・resourceType・resourceId から決定的なキーを生成する', () => {
		const input = { accountId: 'account-1', resourceType: 'folder', resourceId: 'abc' } as const;
		expect(createProtectedResourceKey(input)).toBe('account-1:folder:abc');
		expect(createProtectedResourceKey(input)).toBe(createProtectedResourceKey({ ...input }));
	});

	it('いずれかの要素が異なればキーも異なる', () => {
		const base = { accountId: 'a', resourceType: 'file', resourceId: 'r' } as const;
		const keys = new Set([
			createProtectedResourceKey(base),
			createProtectedResourceKey({ ...base, accountId: 'b' }),
			createProtectedResourceKey({ ...base, resourceType: 'folder' }),
			createProtectedResourceKey({ ...base, resourceId: 's' }),
		]);
		expect(keys.size).toBe(4);
	});

	it('要素に区切り文字を含んでもキーが衝突しない', () => {
		const a = createProtectedResourceKey({
			accountId: 'a:file',
			resourceType: 'file',
			resourceId: 'r',
		});
		const b = createProtectedResourceKey({
			accountId: 'a',
			resourceType: 'file',
			resourceId: 'file:r',
		});
		expect(a).not.toBe(b);
	});

	it('空の識別子や定義外の resourceType では例外を投げる', () => {
		expect(() =>
			createProtectedResourceKey({ accountId: '', resourceType: 'file', resourceId: 'r' }),
		).toThrow();
		expect(() =>
			createProtectedResourceKey({
				accountId: 'a',
				resourceType: 'shortcut' as never,
				resourceId: 'r',
			}),
		).toThrow();
	});
});
