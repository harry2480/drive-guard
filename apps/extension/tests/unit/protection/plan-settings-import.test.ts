import { describe, expect, it } from 'vitest';
import { evaluateSettingsChange } from '@/src/protection/evaluate-settings-change';
import { planSettingsImport } from '@/src/protection/plan-settings-import';
import type { ProtectionSettingsEntry } from '@/src/schemas/protection-settings-file';
import { protectedResource, uuid } from '../helpers/storage-test-setup';

const entry = (overrides: Partial<ProtectionSettingsEntry> = {}): ProtectionSettingsEntry => ({
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	displayName: 'インポートしたフォルダ',
	...overrides,
});

const evaluate = (plan: ReturnType<typeof planSettingsImport>) =>
	evaluateSettingsChange({
		kind: 'IMPORT_SETTINGS',
		currentRules: plan.currentRules,
		resultingRules: plan.resultingRules,
	});

describe('planSettingsImport', () => {
	it('既存にない保護対象は追加し、既存の保護対象は残す（マージ）', () => {
		const existing = protectedResource({ id: uuid(1), resourceId: 'folder-1' });
		const plan = planSettingsImport([existing], [entry({ resourceId: 'folder-2' })]);

		expect(plan.additions).toEqual([entry({ resourceId: 'folder-2' })]);
		expect(plan.modeUpdates).toEqual([]);
		expect(plan.resultingRules.map((rule) => rule.resourceId)).toEqual(['folder-1', 'folder-2']);
		expect(evaluate(plan).decision).toBe('ALLOW');
	});

	it('同じ内容の保護対象は変更なしとして数える', () => {
		const plan = planSettingsImport([protectedResource()], [entry()]);
		expect(plan).toMatchObject({ additions: [], modeUpdates: [], unchangedCount: 1 });
		expect(evaluate(plan).decision).toBe('ALLOW');
	});

	it('保護範囲の拡大（self → recursive）は認証なしの変更になる', () => {
		const existing = protectedResource({ id: uuid(5), protectionMode: 'self' });
		const plan = planSettingsImport([existing], [entry({ protectionMode: 'recursive' })]);
		expect(plan.modeUpdates).toEqual([
			{
				id: uuid(5),
				accountId: 'account-1',
				resourceId: 'folder-1',
				from: 'self',
				to: 'recursive',
			},
		]);
		expect(evaluate(plan).decision).toBe('ALLOW');
	});

	it('保護範囲の縮小（recursive → self）は REDUCE_PROTECTION の追加認証が必要になる', () => {
		const existing = protectedResource({ id: uuid(5), protectionMode: 'recursive' });
		const plan = planSettingsImport([existing], [entry({ protectionMode: 'self' })]);
		expect(plan.modeUpdates).toEqual([
			expect.objectContaining({ id: uuid(5), from: 'recursive', to: 'self' }),
		]);
		expect(evaluate(plan)).toMatchObject({
			decision: 'REQUIRE_AUTH',
			operationType: 'REDUCE_PROTECTION',
			scope: { accountId: 'extension-settings', resourceIds: ['account-1:folder:folder-1'] },
		});
	});

	it('別アカウントの同じリソースIDは別の保護対象として扱う', () => {
		const plan = planSettingsImport(
			[protectedResource()],
			[entry({ accountId: 'account-2', protectionMode: 'self' })],
		);
		expect(plan.additions).toHaveLength(1);
		expect(plan.modeUpdates).toEqual([]);
	});
});
