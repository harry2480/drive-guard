import { describe, expect, it } from 'vitest';
import {
	evaluateSettingsChange,
	findWeakenedImportRules,
	type ImportRule,
	SETTINGS_SCOPE_ACCOUNT_ID,
	settingsScopeResourceId,
} from '@/src/protection/evaluate-settings-change';
import { createProtectedResourceKey } from '@/src/schemas/protected-resource';

const folder = (overrides: Partial<ImportRule> = {}): ImportRule => ({
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	...overrides,
});

const file = (overrides: Partial<ImportRule> = {}): ImportRule => ({
	accountId: 'account-1',
	resourceType: 'file',
	resourceId: 'file-1',
	protectionMode: 'self',
	...overrides,
});

describe('evaluateSettingsChange', () => {
	describe('保護を弱める変更は認証必須と判定する（AC-034・AC-035）', () => {
		it('保護対象の登録解除は REMOVE_PROTECTION として、対象リソースを範囲にする', () => {
			expect(
				evaluateSettingsChange({
					kind: 'REMOVE_PROTECTED_RESOURCE',
					accountId: 'account-1',
					resourceId: 'folder-1',
				}),
			).toEqual({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTION_REMOVED',
				kind: 'REMOVE_PROTECTED_RESOURCE',
				operationType: 'REMOVE_PROTECTION',
				scope: { accountId: 'account-1', resourceIds: ['folder-1'] },
			});
		});

		it('保護範囲の縮小（recursive → self）は REDUCE_PROTECTION', () => {
			expect(
				evaluateSettingsChange({
					kind: 'CHANGE_PROTECTION_MODE',
					accountId: 'account-1',
					resourceId: 'folder-1',
					from: 'recursive',
					to: 'self',
				}),
			).toEqual({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTION_REDUCED',
				kind: 'CHANGE_PROTECTION_MODE',
				operationType: 'REDUCE_PROTECTION',
				scope: { accountId: 'account-1', resourceIds: ['folder-1'] },
			});
		});

		it.each([
			['CHANGE_AUTH_METHOD', 'CHANGE_AUTH', 'AUTH_SETTINGS_CHANGED'],
			['DELETE_CREDENTIAL', 'CHANGE_AUTH', 'AUTH_SETTINGS_CHANGED'],
			['REISSUE_RECOVERY_CODES', 'CHANGE_AUTH', 'AUTH_SETTINGS_CHANGED'],
			['RESET_CONFIG', 'RESET_CONFIG', 'CONFIG_RESET'],
			['DELETE_LOGS', 'DELETE_LOGS', 'LOGS_DELETED'],
		] as const)(
			'%s は %s として、変更の種類ごとの設定範囲にする',
			(kind, operationType, reason) => {
				expect(evaluateSettingsChange({ kind })).toEqual({
					decision: 'REQUIRE_AUTH',
					reasonCode: reason,
					kind,
					operationType,
					scope: {
						accountId: SETTINGS_SCOPE_ACCOUNT_ID,
						resourceIds: [settingsScopeResourceId(kind)],
					},
				});
			},
		);

		it('認証設定の変更でも種類が違えば範囲が異なり、許可を流用できない', () => {
			const reissue = evaluateSettingsChange({ kind: 'REISSUE_RECOVERY_CODES' });
			const deleteCredential = evaluateSettingsChange({ kind: 'DELETE_CREDENTIAL' });
			expect(reissue.decision === 'REQUIRE_AUTH' && reissue.scope.resourceIds).not.toEqual(
				deleteCredential.decision === 'REQUIRE_AUTH' && deleteCredential.scope.resourceIds,
			);
		});

		it('既存の保護対象を解除するインポートは認証必須（AC-075）', () => {
			const result = evaluateSettingsChange({
				kind: 'IMPORT_SETTINGS',
				currentRules: [folder(), file()],
				resultingRules: [file()],
			});
			expect(result).toEqual({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'IMPORT_WEAKENS_PROTECTION',
				kind: 'IMPORT_SETTINGS',
				operationType: 'REDUCE_PROTECTION',
				scope: {
					accountId: SETTINGS_SCOPE_ACCOUNT_ID,
					resourceIds: [createProtectedResourceKey(folder())],
				},
			});
		});

		it('既存の保護範囲を縮小するインポートは認証必須（AC-075）', () => {
			const result = evaluateSettingsChange({
				kind: 'IMPORT_SETTINGS',
				currentRules: [folder()],
				resultingRules: [folder({ protectionMode: 'self' })],
			});
			expect(result).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'IMPORT_WEAKENS_PROTECTION',
				operationType: 'REDUCE_PROTECTION',
			});
		});
	});

	describe('保護を弱めない変更は認証を要求しない', () => {
		it('保護対象の追加', () => {
			expect(
				evaluateSettingsChange({
					kind: 'ADD_PROTECTED_RESOURCE',
					accountId: 'account-1',
					resourceId: 'folder-1',
				}),
			).toEqual({
				decision: 'ALLOW',
				reasonCode: 'PROTECTION_NOT_WEAKENED',
				kind: 'ADD_PROTECTED_RESOURCE',
			});
		});

		it.each([
			['self', 'recursive'],
			['self', 'self'],
			['recursive', 'recursive'],
		] as const)('保護モード %s → %s は拡大または変更なし', (from, to) => {
			expect(
				evaluateSettingsChange({
					kind: 'CHANGE_PROTECTION_MODE',
					accountId: 'account-1',
					resourceId: 'folder-1',
					from,
					to,
				}),
			).toMatchObject({ decision: 'ALLOW', reasonCode: 'PROTECTION_NOT_WEAKENED' });
		});

		it('保護対象を追加・拡大するだけのインポート', () => {
			expect(
				evaluateSettingsChange({
					kind: 'IMPORT_SETTINGS',
					currentRules: [folder({ protectionMode: 'self' })],
					resultingRules: [folder(), file(), folder({ accountId: 'account-2' })],
				}),
			).toMatchObject({ decision: 'ALLOW', kind: 'IMPORT_SETTINGS' });
		});
	});

	describe('入力が不正な場合は拒否する（Fail Closed）', () => {
		it.each([
			['null', null],
			['未知の種類', { kind: 'DISABLE_EVERYTHING' }],
			['空のアカウントID', { kind: 'REMOVE_PROTECTED_RESOURCE', accountId: '', resourceId: 'x' }],
			[
				'不明な保護モード',
				{
					kind: 'CHANGE_PROTECTION_MODE',
					accountId: 'a',
					resourceId: 'x',
					from: 'recursive',
					to: 'none',
				},
			],
		])('%s', (_label, input) => {
			expect(evaluateSettingsChange(input)).toMatchObject({
				decision: 'DENY',
				reasonCode: 'INVALID_INPUT',
				errorCode: 'PROTECTION_UNKNOWN',
			});
		});

		it('種類を読み取れれば記録用に返す', () => {
			expect(evaluateSettingsChange({ kind: 'REMOVE_PROTECTED_RESOURCE' })).toMatchObject({
				decision: 'DENY',
				kind: 'REMOVE_PROTECTED_RESOURCE',
			});
			expect(evaluateSettingsChange({ kind: 'UNKNOWN' })).toMatchObject({ kind: null });
		});

		it.each([
			['現在の一覧の空のリソースID', 'currentRules', { resourceId: '' }],
			['インポート後の一覧の空のリソースID', 'resultingRules', { resourceId: '' }],
			['現在の一覧の空のアカウントID', 'currentRules', { accountId: '' }],
			['インポート後の一覧の空のアカウントID', 'resultingRules', { accountId: '' }],
		] as const)('インポートの%sは例外を投げずに拒否する', (_label, field, override) => {
			const input = {
				kind: 'IMPORT_SETTINGS',
				currentRules: [folder()],
				resultingRules: [folder()],
				[field]: [folder(), { ...file(), ...override }],
			};
			expect(() => evaluateSettingsChange(input)).not.toThrow();
			expect(evaluateSettingsChange(input)).toMatchObject({
				decision: 'DENY',
				reasonCode: 'INVALID_INPUT',
				kind: 'IMPORT_SETTINGS',
			});
		});

		it('重複した保護対象を含むインポートは検証失敗として拒否する', () => {
			expect(
				evaluateSettingsChange({
					kind: 'IMPORT_SETTINGS',
					currentRules: [folder()],
					resultingRules: [folder(), folder({ protectionMode: 'self' })],
				}),
			).toMatchObject({
				decision: 'DENY',
				errorCode: 'IMPORT_VALIDATION_FAILED',
				kind: 'IMPORT_SETTINGS',
			});
		});
	});
});

describe('findWeakenedImportRules', () => {
	it('解除・縮小される保護対象のキーを並べて返す', () => {
		const removed = folder({ resourceId: 'folder-z' });
		const reduced = folder({ resourceId: 'folder-a' });
		expect(
			findWeakenedImportRules(
				[removed, reduced, file()],
				[reduced, file()].map((rule) =>
					rule === reduced ? { ...rule, protectionMode: 'self' as const } : rule,
				),
			),
		).toEqual([createProtectedResourceKey(removed), createProtectedResourceKey(reduced)].sort());
	});

	it('アカウントが異なる同じリソースIDは別の保護対象として扱う', () => {
		expect(findWeakenedImportRules([folder()], [folder({ accountId: 'account-2' })])).toEqual([
			createProtectedResourceKey(folder()),
		]);
	});

	it('弱める保護対象がなければ空', () => {
		expect(findWeakenedImportRules([], [folder()])).toEqual([]);
	});
});
