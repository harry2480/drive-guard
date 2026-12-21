import {
	evaluateDeletionImpact,
	type DeletionImpactInput,
	type DeletionTargetInput,
} from '@/src/protection/evaluate-deletion-impact';
import type { AncestorChain, ProtectionTarget } from '@/src/protection/evaluate-protection';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { describe, expect, it } from 'vitest';

const T0 = '2026-01-01T00:00:00.000Z';
const ACCOUNT = 'account-1';

let uuidCounter = 0;
function nextUuid(): string {
	uuidCounter += 1;
	return `00000000-0000-4000-8000-${uuidCounter.toString().padStart(12, '0')}`;
}

function rule(
	overrides: Partial<ProtectedResource> & Pick<ProtectedResource, 'resourceId'>,
): ProtectedResource {
	return {
		id: nextUuid(),
		accountId: ACCOUNT,
		resourceType: 'file',
		protectionMode: 'self',
		displayName: 'テスト用ファイル',
		createdAt: T0,
		updatedAt: T0,
		lastVerifiedAt: null,
		verificationStatus: 'verified',
		ancestorIds: [],
		ancestorsComplete: true,
		ancestorsRecordedAt: T0,
		...overrides,
	};
}

function chain(ancestorIds: string[], overrides: Partial<AncestorChain> = {}): AncestorChain {
	return { ancestorIds, complete: true, source: 'screen', recordedAt: null, ...overrides };
}

function item(
	target: Partial<ProtectionTarget> & Pick<ProtectionTarget, 'resourceId'>,
	ancestors: AncestorChain | null = chain(['root']),
): DeletionTargetInput {
	return {
		target: { accountId: ACCOUNT, resourceType: 'folder', ...target },
		ancestors,
	};
}

function input(
	targets: DeletionTargetInput[],
	rules: ProtectedResource[] = [],
): DeletionImpactInput {
	return { targets, rules };
}

/** マイドライブ: root > parent > child > protected-file */
const protectedFile = () =>
	rule({
		resourceId: 'protected-file',
		displayName: '契約書.pdf',
		ancestorIds: ['child', 'parent', 'root'],
	});

describe('evaluateDeletionImpact', () => {
	describe('間接削除（FR-006）', () => {
		it('保護ファイルの親フォルダの削除を保護対象として扱う（AC-005）', () => {
			const fileRule = protectedFile();
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'child' }, chain(['parent', 'root']))], [fileRule]),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.reasonCode).toBe('PROTECTED_TARGET_INCLUDED');
			expect(result.errorCode).toBeNull();
			expect(result.protectedCount).toBe(1);
			expect(result.items[0]?.status).toBe('PROTECTED');
			expect(result.items[0]?.reasonCode).toBe('DESCENDANT_PROTECTED');
			expect(result.items[0]?.protection.status).toBe('UNPROTECTED');
			expect(result.items[0]?.indirectResult).toBe('MATCHED');
			expect(result.items[0]?.indirectlyAffected).toEqual([
				{
					ruleId: fileRule.id,
					resourceId: 'protected-file',
					resourceType: 'file',
					protectionMode: 'self',
					displayName: '契約書.pdf',
					depthFromTarget: 1,
					ancestorsComplete: true,
				},
			]);
		});

		it('保護フォルダを含む上位フォルダの削除を保護対象として扱い、深さを返す', () => {
			const folderRule = rule({
				resourceId: 'child',
				resourceType: 'folder',
				protectionMode: 'self',
				ancestorIds: ['parent', 'root'],
			});
			const fileRule = protectedFile();
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'parent' })], [fileRule, folderRule]),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(
				result.items[0]?.indirectlyAffected.map((a) => [a.resourceId, a.depthFromTarget]),
			).toEqual([
				['child', 1],
				['protected-file', 2],
			]);
		});

		it('保護対象の祖先でないフォルダの削除は許可する', () => {
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'other-folder' })], [protectedFile()]),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('NO_PROTECTED_TARGET');
			expect(result.errorCode).toBeNull();
			expect(result.items[0]?.status).toBe('UNPROTECTED');
			expect(result.items[0]?.reasonCode).toBe('NO_PROTECTED_RESOURCE_AFFECTED');
			expect(result.items[0]?.indirectResult).toBe('NOT_MATCHED');
			expect(result.affectedProtectedResources).toEqual([]);
		});

		it('保護対象そのものの削除は直接保護として扱い、間接削除に数えない', () => {
			const folderRule = rule({
				resourceId: 'child',
				resourceType: 'folder',
				protectionMode: 'self',
				ancestorIds: ['parent', 'root'],
			});
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'child' }, chain(['parent', 'root']))], [folderRule]),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.items[0]?.reasonCode).toBe('TARGET_PROTECTED');
			expect(result.items[0]?.protection.status).toBe('DIRECT');
			expect(result.items[0]?.indirectlyAffected).toEqual([]);
		});

		it('継承保護された対象の削除を保護対象として扱う', () => {
			const parentRule = rule({
				resourceId: 'parent',
				resourceType: 'folder',
				protectionMode: 'recursive',
				ancestorIds: ['root'],
			});
			const result = evaluateDeletionImpact(
				input(
					[item({ resourceId: 'file-x', resourceType: 'file' }, chain(['parent', 'root']))],
					[parentRule],
				),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.items[0]?.protection.status).toBe('INHERITED');
			expect(result.items[0]?.reasonCode).toBe('TARGET_PROTECTED');
		});

		it('別アカウントの保護対象は間接削除の判定に使わない（要件 5.3）', () => {
			const otherAccountRule = { ...protectedFile(), accountId: 'account-2' };
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'child' })], [otherAccountRule]),
			);

			expect(result.decision).toBe('ALLOW');
		});

		it('保護ファイルの祖先チェーンにファイルが現れる場合は矛盾として判定不能にする', () => {
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'child', resourceType: 'file' })], [protectedFile()]),
			);

			expect(result.decision).toBe('DENY');
			expect(result.items[0]?.status).toBe('UNKNOWN');
			expect(result.items[0]?.reasonCode).toBe('RECORDED_HIERARCHY_INCONSISTENT');
			expect(result.items[0]?.errorCode).toBe('HIERARCHY_UNRESOLVED');
			expect(result.items[0]?.indirectResult).toBe('UNDETERMINED');
		});

		it('ファイルの削除では、壊れた祖先チェーンに対象が含まれなければ影響しない', () => {
			const broken = rule({ resourceId: 'protected-file', ancestorIds: ['a', 'a'] });
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'file-x', resourceType: 'file' })], [broken]),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.items[0]?.inconsistentRuleIds).toEqual([]);
		});

		it('ショートカットは子孫を持たないリソースとして扱い、参照先の子孫を間接削除に含めない（AC-015）', () => {
			const partial = { ...protectedFile(), ancestorsComplete: false };
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'shortcut-1', resourceType: 'shortcut' })], [partial]),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.items[0]?.incompleteChainRuleIds).toEqual([]);
		});
	});

	describe('祖先・子孫関係を確定できない場合（Fail Closed）', () => {
		it.each([
			['重複', ['parent', 'parent', 'root']],
			['自己参照', ['protected-file', 'root']],
		])('保護対象の記録済み祖先チェーンに%sがある場合はフォルダ削除を拒否する', (_, ancestorIds) => {
			const broken = rule({ resourceId: 'protected-file', ancestorIds });
			const result = evaluateDeletionImpact(input([item({ resourceId: 'unrelated' })], [broken]));

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('UNKNOWN_TARGET_INCLUDED');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
			expect(result.items[0]?.status).toBe('UNKNOWN');
			expect(result.items[0]?.reasonCode).toBe('RECORDED_HIERARCHY_INCONSISTENT');
			expect(result.items[0]?.inconsistentRuleIds).toEqual([broken.id]);
		});

		it('所属フォルダ不明以外の理由で対象自身の祖先を確定できない場合は拒否する（要件 10.4）', () => {
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'file-x', resourceType: 'file' }, null)], [protectedFile()]),
			);

			expect(result.decision).toBe('DENY');
			expect(result.items[0]?.status).toBe('UNKNOWN');
			expect(result.items[0]?.reasonCode).toBe('TARGET_PROTECTION_UNKNOWN');
			expect(result.items[0]?.errorCode).toBe('HIERARCHY_UNRESOLVED');
		});

		it('対象が直接保護されていても、間接削除の影響を確定できなければ拒否する', () => {
			const folderRule = rule({
				resourceId: 'child',
				resourceType: 'folder',
				protectionMode: 'self',
				ancestorIds: ['parent', 'root'],
			});
			const broken = rule({ resourceId: 'protected-file', ancestorIds: ['x', 'x'] });
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'child' }, chain(['parent', 'root']))], [folderRule, broken]),
			);

			expect(result.items[0]?.protection.status).toBe('DIRECT');
			expect(result.items[0]?.status).toBe('UNKNOWN');
			expect(result.decision).toBe('DENY');
		});

		it('祖先チェーンが不完全な保護対象は、記録済みの範囲で一致すれば保護対象として扱う', () => {
			const partial = rule({
				resourceId: 'protected-file',
				ancestorIds: ['child'],
				ancestorsComplete: false,
			});
			const result = evaluateDeletionImpact(input([item({ resourceId: 'child' })], [partial]));

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.items[0]?.indirectlyAffected[0]?.ancestorsComplete).toBe(false);
			expect(result.items[0]?.incompleteChainRuleIds).toEqual([]);
		});

		it('祖先チェーンが不完全で一致しない保護対象は、検知範囲の限界として返す（要件 10.5）', () => {
			const partial = rule({
				resourceId: 'protected-file',
				ancestorIds: ['child'],
				ancestorsComplete: false,
			});
			const result = evaluateDeletionImpact(input([item({ resourceId: 'parent' })], [partial]));

			expect(result.decision).toBe('ALLOW');
			expect(result.items[0]?.incompleteChainRuleIds).toEqual([partial.id]);
		});

		it('ファイルの削除では祖先チェーンの不完全さを限界として返さない', () => {
			const partial = rule({ resourceId: 'protected-file', ancestorsComplete: false });
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'file-x', resourceType: 'file' })], [partial]),
			);

			expect(result.items[0]?.incompleteChainRuleIds).toEqual([]);
		});
	});

	describe('所属フォルダを読み取れない画面からの削除（要件 10.4）', () => {
		const folderless = (resourceId: string, resourceType: ProtectionTarget['resourceType']) => ({
			...item({ resourceId, resourceType }, null),
			folderUnobservable: true,
		});
		const recursiveFolder = () =>
			rule({
				resourceId: 'protected-folder',
				resourceType: 'folder',
				protectionMode: 'recursive',
				ancestorIds: ['root'],
			});

		it('継承しうる保護があれば保護対象の可能性ありとして認証を要求する', () => {
			const result = evaluateDeletionImpact(
				input([folderless('file-x', 'file')], [protectedFile(), recursiveFolder()]),
			);

			expect(result).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
				errorCode: null,
				protectedCount: 0,
				possiblyProtectedCount: 1,
				unknownCount: 0,
			});
			expect(result.items[0]).toMatchObject({
				status: 'POSSIBLY_PROTECTED',
				reasonCode: 'TARGET_FOLDER_UNOBSERVABLE',
				errorCode: null,
			});
		});

		it('継承しうる保護がなければ非保護として許可する', () => {
			const result = evaluateDeletionImpact(
				input([folderless('file-x', 'file')], [protectedFile()]),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.possiblyProtectedCount).toBe(0);
			expect(result.items[0]?.status).toBe('UNPROTECTED');
		});

		it('保護対象と保護対象の可能性ありが混在すれば保護対象として認証を要求する', () => {
			const result = evaluateDeletionImpact(
				input(
					[folderless('protected-file', 'file'), folderless('file-x', 'file')],
					[protectedFile(), recursiveFolder()],
				),
			);

			expect(result).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTED_TARGET_INCLUDED',
				protectedCount: 1,
				possiblyProtectedCount: 1,
			});
		});

		it('判定不能な対象が1件でもあれば操作全体を拒否する', () => {
			const result = evaluateDeletionImpact(
				input(
					[
						folderless('file-x', 'file'),
						item({ resourceId: 'file-y', resourceType: 'file' }, null),
					],
					[recursiveFolder()],
				),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('UNKNOWN_TARGET_INCLUDED');
			expect(result.possiblyProtectedCount).toBe(1);
			expect(result.unknownCount).toBe(1);
		});
	});

	describe('共有ドライブ削除（FR-009）', () => {
		it('共有ドライブ全体が保護対象でなくても、内部に保護対象があれば保護対象とする（AC-009）', () => {
			const inDrive = rule({
				resourceId: 'drive-file',
				displayName: '設計書',
				ancestorIds: ['drive-folder', 'shared-drive-1'],
			});
			const result = evaluateDeletionImpact(
				input(
					[item({ resourceId: 'shared-drive-1', resourceType: 'drive' }, chain([]))],
					[inDrive],
				),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.items[0]?.protection.status).toBe('UNPROTECTED');
			expect(result.items[0]?.reasonCode).toBe('DESCENDANT_PROTECTED');
			expect(result.items[0]?.indirectlyAffected[0]?.depthFromTarget).toBe(2);
		});

		it('保護された共有ドライブ自体の削除を保護対象とする', () => {
			const driveRule = rule({
				resourceId: 'shared-drive-1',
				resourceType: 'drive',
				protectionMode: 'recursive',
			});
			const result = evaluateDeletionImpact(
				input(
					[item({ resourceId: 'shared-drive-1', resourceType: 'drive' }, chain([]))],
					[driveRule],
				),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.items[0]?.protection.status).toBe('DIRECT');
		});

		it('内部に保護対象がない共有ドライブの削除は許可する', () => {
			const result = evaluateDeletionImpact(
				input(
					[item({ resourceId: 'shared-drive-2', resourceType: 'drive' }, chain([]))],
					[protectedFile()],
				),
			);

			expect(result.decision).toBe('ALLOW');
		});
	});

	describe('一括操作（FR-007）', () => {
		it('保護対象を1件でも含む複数選択は操作全体に認証を要求し、件数と影響を返す（AC-006）', () => {
			const fileRule = protectedFile();
			const result = evaluateDeletionImpact(
				input(
					[
						item({ resourceId: 'free-1', resourceType: 'file' }),
						item({ resourceId: 'child' }, chain(['parent', 'root'])),
						item({ resourceId: 'free-2', resourceType: 'file' }),
					],
					[fileRule],
				),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.totalCount).toBe(3);
			expect(result.protectedCount).toBe(1);
			expect(result.unknownCount).toBe(0);
			expect(result.items.map((i) => [i.target.resourceId, i.status])).toEqual([
				['free-1', 'UNPROTECTED'],
				['child', 'PROTECTED'],
				['free-2', 'UNPROTECTED'],
			]);
			expect(result.affectedProtectedResources).toEqual([
				{
					ruleId: fileRule.id,
					resourceId: 'protected-file',
					resourceType: 'file',
					protectionMode: 'self',
					displayName: '契約書.pdf',
					ancestorsComplete: true,
					viaTargetResourceIds: ['child'],
				},
			]);
		});

		it('判定不能を1件でも含む複数選択は保護対象があっても操作全体を拒否する', () => {
			const fileRule = protectedFile();
			const result = evaluateDeletionImpact(
				input(
					[
						item({ resourceId: 'child' }, chain(['parent', 'root'])),
						item({ resourceId: 'free-1', resourceType: 'file' }, null),
					],
					[fileRule],
				),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('UNKNOWN_TARGET_INCLUDED');
			expect(result.protectedCount).toBe(1);
			expect(result.unknownCount).toBe(1);
		});

		it('同じ保護対象に影響する複数の削除対象をまとめて返す', () => {
			const fileRule = protectedFile();
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'parent' }), item({ resourceId: 'child' })], [fileRule]),
			);

			expect(result.protectedCount).toBe(2);
			expect(result.affectedProtectedResources).toHaveLength(1);
			expect(result.affectedProtectedResources[0]?.viaTargetResourceIds).toEqual([
				'parent',
				'child',
			]);
		});

		it('保護対象を含まない複数選択は許可する', () => {
			const result = evaluateDeletionImpact(
				input(
					[item({ resourceId: 'a', resourceType: 'file' }), item({ resourceId: 'b' })],
					[protectedFile()],
				),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.totalCount).toBe(2);
			expect(result.protectedCount).toBe(0);
		});
	});

	describe('不正な入力', () => {
		it.each([
			['null', null],
			['targets が空', { targets: [], rules: [] }],
			['targets が欠落', { rules: [] }],
			['対象 ID が空文字', { targets: [item({ resourceId: '' })], rules: [] }],
		])('%s の場合は拒否する', (_, value) => {
			const result = evaluateDeletionImpact(value);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
			expect(result.items).toEqual([]);
		});

		it('同じリソースが重複して選択されている場合は拒否する', () => {
			const result = evaluateDeletionImpact(
				input([item({ resourceId: 'a' }), item({ resourceId: 'a' })]),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
			expect(result.totalCount).toBe(2);
			expect(result.unknownCount).toBe(2);
		});

		it('複数アカウントの対象が混在する場合は拒否する', () => {
			const result = evaluateDeletionImpact(
				input([
					item({ resourceId: 'a' }),
					{
						...item({ resourceId: 'b' }),
						target: { accountId: 'account-2', resourceId: 'b', resourceType: 'file' },
					},
				]),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
		});
	});
});
