import type { AncestorChain, ProtectionTarget } from '@/src/protection/evaluate-protection';
import {
	evaluateMoveProtection,
	type DriveLocation,
	type MoveLocation,
	type MoveProtectionInput,
} from '@/src/protection/evaluate-move-protection';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { describe, expect, it } from 'vitest';

const T0 = '2026-01-01T00:00:00.000Z';
const ACCOUNT = 'account-1';
const MY_DRIVE: DriveLocation = { kind: 'my_drive' };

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

function at(ancestorIds: string[] | null, drive: DriveLocation | null = MY_DRIVE): MoveLocation {
	return { ancestors: ancestorIds === null ? null : chain(ancestorIds), drive };
}

function sharedDrive(driveId: string): DriveLocation {
	return { kind: 'shared_drive', driveId };
}

function input(overrides: Partial<MoveProtectionInput> = {}): MoveProtectionInput {
	return {
		target: target(),
		source: at(['folder-a', 'root']),
		destination: at(['folder-b', 'root']),
		rules: [],
		...overrides,
	};
}

describe('evaluateMoveProtection', () => {
	describe('保護が弱まる移動（AC-012）', () => {
		it('保護階層から非保護階層へのファイル移動は認証を要求する', () => {
			const protectedFolder = rule({ resourceId: 'folder-a' });
			const result = evaluateMoveProtection(input({ rules: [protectedFolder] }));

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.reasonCode).toBe('PROTECTION_WEAKENED');
			expect(result.errorCode).toBeNull();
			expect(result.before?.status).toBe('INHERITED');
			expect(result.after?.status).toBe('UNPROTECTED');
			expect(result.beforeLevel).toBe('FULL');
			expect(result.afterLevel).toBe('NONE');
		});

		it('保護階層の上位フォルダを含むフォルダを非保護階層へ移動すると認証を要求する', () => {
			// folder-x は保護階層 folder-a の配下にあり、子孫も継承保護されている
			const protectedFolder = rule({ resourceId: 'folder-a' });
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					source: at(['folder-a', 'root']),
					destination: at(['folder-b', 'root']),
					rules: [protectedFolder],
				}),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.reasonCode).toBe('PROTECTION_WEAKENED');
		});

		it('単体保護のフォルダを保護階層外へ移動すると、子孫の継承保護が失われるため認証を要求する', () => {
			const selfRule = rule({ resourceId: 'folder-x', protectionMode: 'self' });
			const parentRule = rule({ resourceId: 'folder-a' });
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					rules: [selfRule, parentRule],
				}),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.before?.status).toBe('DIRECT');
			expect(result.after?.status).toBe('DIRECT');
			expect(result.beforeLevel).toBe('FULL');
			expect(result.afterLevel).toBe('SELF');
		});

		it('保護された共有ドライブから別の共有ドライブへの移動は認証を要求する', () => {
			const driveRule = rule({ resourceId: 'drive-1', resourceType: 'drive' });
			const result = evaluateMoveProtection(
				input({
					source: at(['folder-a', 'drive-1'], sharedDrive('drive-1')),
					destination: at(['folder-b', 'drive-2'], sharedDrive('drive-2')),
					rules: [driveRule],
				}),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.moveKind).toBe('BETWEEN_SHARED_DRIVES');
		});

		it('保護された共有ドライブからマイドライブへの移動は認証を要求する', () => {
			const driveRule = rule({ resourceId: 'drive-1', resourceType: 'drive' });
			const result = evaluateMoveProtection(
				input({
					source: at(['folder-a', 'drive-1'], sharedDrive('drive-1')),
					destination: at(['folder-b', 'root'], MY_DRIVE),
					rules: [driveRule],
				}),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.moveKind).toBe('SHARED_DRIVE_TO_MY_DRIVE');
		});

		it('マイドライブの保護階層から非保護の共有ドライブへの移動は認証を要求する', () => {
			const protectedFolder = rule({ resourceId: 'folder-a' });
			const result = evaluateMoveProtection(
				input({
					source: at(['folder-a', 'root'], MY_DRIVE),
					destination: at(['folder-b', 'drive-2'], sharedDrive('drive-2')),
					rules: [protectedFolder],
				}),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.moveKind).toBe('MY_DRIVE_TO_SHARED_DRIVE');
		});

		it('パンくずに共有ドライブが含まれなくても、所属ドライブの再帰保護を移動前の保護として扱う', () => {
			const driveRule = rule({ resourceId: 'drive-1', resourceType: 'drive' });
			const result = evaluateMoveProtection(
				input({
					source: {
						ancestors: chain(['folder-a'], { complete: false }),
						drive: sharedDrive('drive-1'),
					},
					destination: at(['folder-b', 'root'], MY_DRIVE),
					rules: [driveRule],
				}),
			);

			expect(result.decision).toBe('REQUIRE_AUTH');
			expect(result.before?.status).toBe('INHERITED');
		});
	});

	describe('保護が維持される移動（AC-013）', () => {
		it('非保護のリソースの移動は許可する', () => {
			const result = evaluateMoveProtection(input());

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('NOT_PROTECTED');
			expect(result.errorCode).toBeNull();
			expect(result.beforeLevel).toBe('NONE');
		});

		it('非保護のリソースを保護階層へ移動するのは許可する', () => {
			const protectedFolder = rule({ resourceId: 'folder-b' });
			const result = evaluateMoveProtection(input({ rules: [protectedFolder] }));

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('NOT_PROTECTED');
			expect(result.after?.status).toBe('INHERITED');
		});

		it('同じ保護階層の中での移動は許可する', () => {
			const protectedFolder = rule({ resourceId: 'folder-p' });
			const result = evaluateMoveProtection(
				input({
					source: at(['folder-a', 'folder-p', 'root']),
					destination: at(['folder-b', 'folder-p', 'root']),
					rules: [protectedFolder],
				}),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('PROTECTION_MAINTAINED');
		});

		it('別の保護階層への移動は、保護の強さが同等なので許可する', () => {
			const result = evaluateMoveProtection(
				input({ rules: [rule({ resourceId: 'folder-a' }), rule({ resourceId: 'folder-b' })] }),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('PROTECTION_MAINTAINED');
		});

		it('個別登録されたファイルは保護階層外へ移動しても保護が維持されるため許可する', () => {
			const fileRule = rule({ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' });
			const result = evaluateMoveProtection(
				input({ rules: [fileRule, rule({ resourceId: 'folder-a' })] }),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('PROTECTION_MAINTAINED');
			expect(result.after?.status).toBe('DIRECT');
		});

		it('再帰保護で個別登録されたフォルダは、共有ドライブ間で移動しても許可する', () => {
			const folderRule = rule({ resourceId: 'folder-x' });
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					source: at(['folder-a', 'drive-1'], sharedDrive('drive-1')),
					destination: at(['folder-b', 'drive-2'], sharedDrive('drive-2')),
					rules: [folderRule],
				}),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.moveKind).toBe('BETWEEN_SHARED_DRIVES');
		});

		it('個別登録されたファイルは、移動先の祖先情報が取得できなくても保護が維持されるため許可する', () => {
			const fileRule = rule({ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' });
			const result = evaluateMoveProtection(
				input({ destination: at(null), rules: [fileRule, rule({ resourceId: 'folder-a' })] }),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.reasonCode).toBe('PROTECTION_MAINTAINED');
		});

		it('同じ共有ドライブ内の移動は WITHIN_SHARED_DRIVE に分類する', () => {
			const result = evaluateMoveProtection(
				input({
					source: at(['folder-a', 'drive-1'], sharedDrive('drive-1')),
					destination: at(['folder-b', 'drive-1'], sharedDrive('drive-1')),
					rules: [rule({ resourceId: 'drive-1', resourceType: 'drive' })],
				}),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.moveKind).toBe('WITHIN_SHARED_DRIVE');
		});
	});

	describe('保護階層を含むフォルダの移動', () => {
		it('子孫に個別登録の保護対象を含むフォルダの移動は、子孫の保護が維持されるため許可し、該当ルールを返す', () => {
			const childRule = rule({ resourceId: 'folder-child', ancestorIds: ['folder-x', 'folder-a'] });
			const otherRule = rule({ resourceId: 'folder-other', ancestorIds: ['folder-z'] });
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					destination: at(['folder-b', 'drive-2'], sharedDrive('drive-2')),
					rules: [childRule, otherRule],
				}),
			);

			expect(result.decision).toBe('ALLOW');
			expect(result.containedRuleIds).toEqual([childRule.id]);
		});

		it('ファイルの移動では子孫のルールを返さない', () => {
			const result = evaluateMoveProtection(
				input({ rules: [rule({ resourceId: 'folder-c', ancestorIds: ['file-1'] })] }),
			);

			expect(result.containedRuleIds).toEqual([]);
		});
	});

	describe('判定不能時は拒否する（Fail Closed）', () => {
		it('移動元の祖先情報が取得できず保護状態を確定できない場合は拒否する', () => {
			const result = evaluateMoveProtection(input({ source: at(null) }));

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('SOURCE_UNDETERMINED');
			expect(result.errorCode).toBe('HIERARCHY_UNRESOLVED');
			expect(result.before?.status).toBe('UNKNOWN');
		});

		it('移動先の祖先チェーンが不完全で保護状態を確定できない場合は拒否する', () => {
			const result = evaluateMoveProtection(
				input({
					destination: { ancestors: chain(['folder-b'], { complete: false }), drive: MY_DRIVE },
				}),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('DESTINATION_UNDETERMINED');
		});

		it('自分自身の配下への移動は階層の食い違いとして拒否する', () => {
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					destination: at(['folder-x', 'folder-a', 'root']),
				}),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('DESTINATION_UNDETERMINED');
			expect(result.after?.reasonCode).toBe('HIERARCHY_INCONSISTENT');
		});

		it('単体保護のフォルダで、移動前の継承保護の有無が確定できず比較できない場合は拒否する', () => {
			const selfRule = rule({ resourceId: 'folder-x', protectionMode: 'self' });
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					source: at(null),
					rules: [selfRule],
				}),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('COMPARISON_UNDETERMINED');
			expect(result.errorCode).toBe('HIERARCHY_UNRESOLVED');
			expect(result.beforeLevel).toBeNull();
			expect(result.afterLevel).toBe('SELF');
		});

		it('単体保護のフォルダで、移動先の継承保護の有無が確定できず比較できない場合は拒否する', () => {
			const selfRule = rule({ resourceId: 'folder-x', protectionMode: 'self' });
			const result = evaluateMoveProtection(
				input({
					target: target({ resourceId: 'folder-x', resourceType: 'folder' }),
					destination: at(null),
					rules: [selfRule, rule({ resourceId: 'folder-a' })],
				}),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('COMPARISON_UNDETERMINED');
		});

		it('共有ドライブの ID が祖先チェーンの最上位以外に現れる場合は拒否する', () => {
			const result = evaluateMoveProtection(
				input({ destination: at(['drive-2', 'folder-b'], sharedDrive('drive-2')) }),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('DRIVE_INCONSISTENT');
			expect(result.errorCode).toBe('HIERARCHY_UNRESOLVED');
		});

		it('完全な祖先チェーンの最上位が所属する共有ドライブと異なる場合は拒否する', () => {
			const result = evaluateMoveProtection(
				input({ source: at(['folder-a', 'drive-9'], sharedDrive('drive-1')) }),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('DRIVE_INCONSISTENT');
		});

		it('入力が不正な場合は例外を投げずに拒否する', () => {
			const result = evaluateMoveProtection({ target: { accountId: '' } });

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
			expect(result.errorCode).toBe('PROTECTION_UNKNOWN');
			expect(result.target).toBeNull();
		});

		it('共有ドライブ自体を移動対象にした場合は不正な入力として拒否する', () => {
			const result = evaluateMoveProtection(
				input({ target: target({ resourceId: 'drive-1', resourceType: 'drive' }) }),
			);

			expect(result.decision).toBe('DENY');
			expect(result.reasonCode).toBe('INVALID_INPUT');
		});

		it('所属ドライブが判定できない場合は移動種別を UNDETERMINED とし、祖先チェーンで判定する', () => {
			const result = evaluateMoveProtection(
				input({
					destination: at(['folder-b', 'root'], null),
					rules: [rule({ resourceId: 'folder-a' })],
				}),
			);

			expect(result.moveKind).toBe('UNDETERMINED');
			expect(result.decision).toBe('REQUIRE_AUTH');
		});
	});

	it('他のアカウントの保護ルールは移動前後の判定に使わない', () => {
		const otherAccountRule = rule({ resourceId: 'folder-a', accountId: 'account-2' });
		const result = evaluateMoveProtection(input({ rules: [otherAccountRule] }));

		expect(result.decision).toBe('ALLOW');
		expect(result.reasonCode).toBe('NOT_PROTECTED');
	});
});
