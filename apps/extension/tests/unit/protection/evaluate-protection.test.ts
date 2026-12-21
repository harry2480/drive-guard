import {
	evaluateProtection,
	type AncestorChain,
	type ProtectionEvaluationInput,
	type ProtectionTarget,
} from '@/src/protection/evaluate-protection';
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
		resourceType: 'folder',
		protectionMode: 'recursive',
		displayName: 'テスト用フォルダ',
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

function target(overrides: Partial<ProtectionTarget> = {}): ProtectionTarget {
	return { accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file', ...overrides };
}

function chain(ancestorIds: string[], overrides: Partial<AncestorChain> = {}): AncestorChain {
	return { ancestorIds, complete: true, source: 'screen', recordedAt: null, ...overrides };
}

function input(overrides: Partial<ProtectionEvaluationInput> = {}): ProtectionEvaluationInput {
	return { target: target(), ancestors: chain(['root']), rules: [], ...overrides };
}

describe('evaluateProtection', () => {
	describe('直接保護', () => {
		it('個別保護されたファイルを DIRECT と判定する（AC-002）', () => {
			const fileRule = rule({ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' });
			const result = evaluateProtection(input({ rules: [fileRule] }));

			expect(result.status).toBe('DIRECT');
			expect(result.reasonCode).toBe('DIRECT_RULE_MATCHED');
			expect(result.errorCode).toBeNull();
			expect(result.directResult).toBe('MATCHED');
			expect(result.inheritanceResult).toBe('NOT_MATCHED');
			expect(result.appliedRules).toEqual([
				{
					ruleId: fileRule.id,
					resourceId: 'file-1',
					resourceType: 'file',
					protectionMode: 'self',
					basis: 'DIRECT',
					ancestorDepth: 0,
				},
			]);
		});

		it('保護フォルダ自体を DIRECT と判定する（AC-003）', () => {
			const folderRule = rule({ resourceId: 'folder-1', protectionMode: 'self' });
			const result = evaluateProtection(
				input({
					target: target({ resourceId: 'folder-1', resourceType: 'folder' }),
					rules: [folderRule],
				}),
			);
			expect(result.status).toBe('DIRECT');
		});

		it('保護された共有ドライブ自体を DIRECT と判定する', () => {
			const driveRule = rule({ resourceId: 'drive-1', resourceType: 'drive' });
			const result = evaluateProtection(
				input({
					target: target({ resourceId: 'drive-1', resourceType: 'drive' }),
					ancestors: chain([]),
					rules: [driveRule],
				}),
			);
			expect(result.status).toBe('DIRECT');
		});

		it('名前が変わっても ID で照合するため保護を維持する（AC-010）', () => {
			const fileRule = rule({
				resourceId: 'file-1',
				resourceType: 'file',
				protectionMode: 'self',
				displayName: '変更前の名前',
			});
			// 判定入力に表示名は含まれず、ID のみで判定する
			const result = evaluateProtection(input({ rules: [fileRule] }));
			expect(result.status).toBe('DIRECT');
		});

		it('祖先情報が取得できなくても直接保護は DIRECT と判定する', () => {
			const fileRule = rule({ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' });
			const result = evaluateProtection(input({ ancestors: null, rules: [fileRule] }));

			expect(result.status).toBe('DIRECT');
			expect(result.inheritanceResult).toBe('UNDETERMINED');
			expect(result.ancestorCheck).toBe('UNAVAILABLE');
		});

		it('他アカウントの保護ルールは適用しない', () => {
			const otherAccountRule = rule({
				accountId: 'account-2',
				resourceId: 'file-1',
				resourceType: 'file',
				protectionMode: 'self',
			});
			const result = evaluateProtection(input({ rules: [otherAccountRule] }));
			expect(result.status).toBe('UNPROTECTED');
		});
	});

	describe('継承保護', () => {
		it('再帰保護フォルダ配下のファイルを INHERITED と判定する（AC-004）', () => {
			const folderRule = rule({ resourceId: 'folder-1' });
			const result = evaluateProtection(
				input({ ancestors: chain(['sub-1', 'folder-1', 'root']), rules: [folderRule] }),
			);

			expect(result.status).toBe('INHERITED');
			expect(result.reasonCode).toBe('INHERITED_RULE_MATCHED');
			expect(result.directResult).toBe('NOT_MATCHED');
			expect(result.inheritanceResult).toBe('MATCHED');
			expect(result.appliedRules).toEqual([
				{
					ruleId: folderRule.id,
					resourceId: 'folder-1',
					resourceType: 'folder',
					protectionMode: 'recursive',
					basis: 'INHERITED',
					ancestorDepth: 2,
				},
			]);
		});

		it('保護階層に後から追加されたリソースも祖先チェーンから INHERITED と判定する（AC-011）', () => {
			const folderRule = rule({ resourceId: 'folder-1' });
			const result = evaluateProtection(
				input({
					target: target({ resourceId: 'new-file-added-later' }),
					ancestors: chain(['folder-1']),
					rules: [folderRule],
				}),
			);
			expect(result.status).toBe('INHERITED');
		});

		it('共有ドライブ配下のリソースを INHERITED と判定する', () => {
			const driveRule = rule({ resourceId: 'drive-1', resourceType: 'drive' });
			const result = evaluateProtection(
				input({ ancestors: chain(['folder-x', 'drive-1']), rules: [driveRule] }),
			);
			expect(result.status).toBe('INHERITED');
		});

		it('フォルダ単体の保護（self）は子孫に継承しない', () => {
			const selfFolderRule = rule({ resourceId: 'folder-1', protectionMode: 'self' });
			const result = evaluateProtection(
				input({ ancestors: chain(['folder-1', 'root']), rules: [selfFolderRule] }),
			);

			expect(result.status).toBe('UNPROTECTED');
			expect(result.reasonCode).toBe('NO_RULE_MATCHED');
			expect(result.appliedRules).toEqual([]);
		});

		it('祖先チェーンが不完全でも、取得できた範囲に再帰保護があれば INHERITED と判定する', () => {
			const folderRule = rule({ resourceId: 'folder-1' });
			const result = evaluateProtection(
				input({ ancestors: chain(['folder-1'], { complete: false }), rules: [folderRule] }),
			);

			expect(result.status).toBe('INHERITED');
			expect(result.ancestorCheck).toBe('INCOMPLETE');
		});

		it('階層の深さに固定上限を設けない（FR-003）', () => {
			const depth = 10_000;
			const ancestorIds = Array.from({ length: depth }, (_, i) => `folder-${i}`);
			const deepestRule = rule({ resourceId: `folder-${depth - 1}` });
			const result = evaluateProtection(
				input({ ancestors: chain(ancestorIds), rules: [deepestRule] }),
			);

			expect(result.status).toBe('INHERITED');
			expect(result.appliedRules[0]?.ancestorDepth).toBe(depth);
		});
	});

	describe('保護ルールの重複（AC-018）', () => {
		it('直接保護と継承保護が重なる場合は DIRECT を優先し、全ルールを返す', () => {
			const fileRule = rule({ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' });
			const nearRule = rule({ resourceId: 'folder-near' });
			const farRule = rule({ resourceId: 'drive-1', resourceType: 'drive' });
			const result = evaluateProtection(
				input({
					ancestors: chain(['folder-near', 'folder-mid', 'drive-1']),
					// 入力順に依存せず、直接保護 → 近い祖先の順に並ぶ
					rules: [farRule, nearRule, fileRule],
				}),
			);

			expect(result.status).toBe('DIRECT');
			expect(result.directResult).toBe('MATCHED');
			expect(result.inheritanceResult).toBe('MATCHED');
			expect(result.appliedRules.map((r) => [r.ruleId, r.basis, r.ancestorDepth])).toEqual([
				[fileRule.id, 'DIRECT', 0],
				[nearRule.id, 'INHERITED', 1],
				[farRule.id, 'INHERITED', 3],
			]);
		});

		it('一部のルールが外れても他のルールで保護を継続する', () => {
			const outer = rule({ resourceId: 'folder-outer' });
			const result = evaluateProtection(
				input({ ancestors: chain(['folder-inner', 'folder-outer']), rules: [outer] }),
			);
			expect(result.status).toBe('INHERITED');
		});
	});

	describe('ショートカット（AC-015）', () => {
		it('参照先が保護されていてもショートカット自体は直接保護しない', () => {
			const referentRule = rule({
				resourceId: 'referent-1',
				resourceType: 'file',
				protectionMode: 'self',
			});
			const result = evaluateProtection(
				input({
					target: target({ resourceId: 'shortcut-1', resourceType: 'shortcut' }),
					rules: [referentRule],
				}),
			);

			expect(result.status).toBe('UNPROTECTED');
			expect(result.directResult).toBe('NOT_MATCHED');
		});

		it('保護階層内のショートカットは INHERITED と判定する', () => {
			const folderRule = rule({ resourceId: 'folder-1' });
			const result = evaluateProtection(
				input({
					target: target({ resourceId: 'shortcut-1', resourceType: 'shortcut' }),
					ancestors: chain(['folder-1']),
					rules: [folderRule],
				}),
			);
			expect(result.status).toBe('INHERITED');
		});

		it('ショートカット経由ではなく参照先自体を対象にした場合は DIRECT と判定する', () => {
			const referentRule = rule({
				resourceId: 'referent-1',
				resourceType: 'file',
				protectionMode: 'self',
			});
			const result = evaluateProtection(
				input({ target: target({ resourceId: 'referent-1' }), rules: [referentRule] }),
			);
			expect(result.status).toBe('DIRECT');
		});
	});

	describe('非保護', () => {
		it('祖先チェーンが完全でどのルールにも該当しない場合のみ UNPROTECTED と判定する', () => {
			const result = evaluateProtection(
				input({ ancestors: chain(['folder-a', 'root'], { source: 'record', recordedAt: T0 }) }),
			);

			expect(result).toEqual({
				status: 'UNPROTECTED',
				reasonCode: 'NO_RULE_MATCHED',
				errorCode: null,
				target: target(),
				appliedRules: [],
				directResult: 'NOT_MATCHED',
				inheritanceResult: 'NOT_MATCHED',
				ancestorCheck: 'COMPLETE',
				ancestorSource: 'record',
				ancestorsRecordedAt: T0,
			});
		});

		it('ルートにある（祖先が空の）リソースも完全な祖先チェーンとして判定する', () => {
			const result = evaluateProtection(input({ ancestors: chain([]) }));
			expect(result.status).toBe('UNPROTECTED');
		});
	});

	describe('所属フォルダを読み取れない画面からの操作（要件 10.4）', () => {
		const recursiveFolder = () => rule({ resourceId: 'folder-1' });
		const selfFile = (resourceId: string) =>
			rule({ resourceId, resourceType: 'file', protectionMode: 'self' });

		it('継承しうる保護（再帰保護）があれば FOLDER_UNOBSERVABLE として UNKNOWN と判定する', () => {
			const result = evaluateProtection(
				input({ ancestors: null, folderUnobservable: true, rules: [recursiveFolder()] }),
			);

			expect(result).toMatchObject({
				status: 'UNKNOWN',
				reasonCode: 'FOLDER_UNOBSERVABLE',
				errorCode: 'HIERARCHY_UNRESOLVED',
				inheritanceResult: 'UNDETERMINED',
				ancestorCheck: 'UNAVAILABLE',
			});
		});

		it('継承しうる保護がなければ継承は起こりえないため UNPROTECTED と判定する', () => {
			const result = evaluateProtection(
				input({
					ancestors: null,
					folderUnobservable: true,
					rules: [selfFile('other-file'), rule({ resourceId: 'folder-2', protectionMode: 'self' })],
				}),
			);

			expect(result).toMatchObject({
				status: 'UNPROTECTED',
				reasonCode: 'NO_INHERITABLE_RULE',
				errorCode: null,
				inheritanceResult: 'NOT_MATCHED',
				ancestorCheck: 'UNAVAILABLE',
			});
		});

		it('対象そのものが保護対象なら継承しうる保護があっても DIRECT と判定する', () => {
			const result = evaluateProtection(
				input({
					ancestors: null,
					folderUnobservable: true,
					rules: [selfFile('file-1'), recursiveFolder()],
				}),
			);

			expect(result.status).toBe('DIRECT');
			expect(result.reasonCode).toBe('DIRECT_RULE_MATCHED');
		});

		it('所属フォルダ不明でない祖先情報の欠落は、再帰保護がなくても UNKNOWN のままにする', () => {
			const result = evaluateProtection(input({ ancestors: null, rules: [] }));

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('ANCESTORS_UNAVAILABLE');
		});

		it('祖先チェーンがあるのに所属フォルダ不明を指定した入力は不正として UNKNOWN にする', () => {
			const result = evaluateProtection(input({ folderUnobservable: true }));

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('INVALID_INPUT');
		});
	});

	describe('判定不能（Fail Closed）', () => {
		it('祖先情報が取得できない場合は UNKNOWN と判定する', () => {
			const result = evaluateProtection(input({ ancestors: null }));

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('ANCESTORS_UNAVAILABLE');
			expect(result.errorCode).toBe('HIERARCHY_UNRESOLVED');
			expect(result.ancestorCheck).toBe('UNAVAILABLE');
			expect(result.ancestorSource).toBeNull();
		});

		it('祖先チェーンが不完全で保護が見つからない場合は UNPROTECTED ではなく UNKNOWN と判定する', () => {
			const result = evaluateProtection(
				input({
					ancestors: chain(['folder-a'], { complete: false }),
					rules: [rule({ resourceId: 'unrelated' })],
				}),
			);

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('ANCESTORS_INCOMPLETE');
			expect(result.errorCode).toBe('HIERARCHY_UNRESOLVED');
			expect(result.inheritanceResult).toBe('UNDETERMINED');
			expect(result.ancestorCheck).toBe('INCOMPLETE');
		});

		it('祖先チェーンに重複がある場合は UNKNOWN と判定する', () => {
			const folderRule = rule({ resourceId: 'folder-1' });
			const result = evaluateProtection(
				input({ ancestors: chain(['folder-1', 'folder-2', 'folder-1']), rules: [folderRule] }),
			);

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('HIERARCHY_INCONSISTENT');
			expect(result.errorCode).toBe('HIERARCHY_UNRESOLVED');
			expect(result.ancestorCheck).toBe('INVALID');
			expect(result.appliedRules).toEqual([]);
		});

		it('対象自身が祖先チェーンに含まれる場合は UNKNOWN と判定する', () => {
			const result = evaluateProtection(input({ ancestors: chain(['folder-a', 'file-1']) }));
			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('HIERARCHY_INCONSISTENT');
		});

		it('同じ ID で種別が食い違う保護ルールがある場合は UNKNOWN と判定する', () => {
			const mismatched = rule({ resourceId: 'file-1', resourceType: 'folder' });
			const result = evaluateProtection(input({ rules: [mismatched] }));

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('RESOURCE_TYPE_MISMATCH');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
			expect(result.ancestorCheck).toBe('COMPLETE');
			expect(result.appliedRules).toEqual([]);
		});

		it('種別の食い違いは祖先情報がなくても UNKNOWN と判定する', () => {
			const mismatched = rule({ resourceId: 'file-1', resourceType: 'folder' });
			const result = evaluateProtection(input({ ancestors: null, rules: [mismatched] }));

			expect(result.reasonCode).toBe('RESOURCE_TYPE_MISMATCH');
			expect(result.ancestorCheck).toBe('UNAVAILABLE');
		});

		it.each([
			['入力が null', null],
			['対象のリソース ID が空', { ...input(), target: { ...target(), resourceId: '' } }],
			['未知のリソース種別', { ...input(), target: { ...target(), resourceType: 'unknown' } }],
			['祖先 ID が空文字', { ...input(), ancestors: chain(['']) }],
			['不正な保護ルール', { ...input(), rules: [{ resourceId: 'file-1' }] }],
			[
				'ファイルの再帰保護ルール',
				{ ...input(), rules: [rule({ resourceId: 'f', resourceType: 'file' })] },
			],
		])('入力が不正な場合（%s）は例外を投げず UNKNOWN と判定する', (_, invalid) => {
			const result = evaluateProtection(invalid);

			expect(result.status).toBe('UNKNOWN');
			expect(result.reasonCode).toBe('INVALID_INPUT');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
			expect(result.target).toBeNull();
			expect(result.appliedRules).toEqual([]);
		});
	});
});
