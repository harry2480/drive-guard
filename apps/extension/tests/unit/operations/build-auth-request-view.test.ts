import {
	buildAuthRequestView,
	type BuildAuthRequestViewInput,
} from '@/src/operations/build-auth-request-view';
import { evaluateDeletionImpact } from '@/src/protection/evaluate-deletion-impact';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { describe, expect, it } from 'vitest';
import { REQUEST_ID } from '../helpers/auth-request-fixture';

const T0 = '2026-01-01T00:00:00.000Z';
const ACCOUNT = 'account-1';

function rule(
	overrides: Partial<ProtectedResource> & Pick<ProtectedResource, 'id' | 'resourceId'>,
) {
	return {
		accountId: ACCOUNT,
		resourceType: 'file',
		protectionMode: 'self',
		displayName: '契約書.pdf',
		createdAt: T0,
		updatedAt: T0,
		lastVerifiedAt: null,
		verificationStatus: 'verified',
		ancestorIds: [],
		ancestorsComplete: true,
		ancestorsRecordedAt: T0,
		...overrides,
	} satisfies ProtectedResource;
}

/** マイドライブ: root > projects(保護・配下を含む) > contract.pdf(保護) */
const RULES: ProtectedResource[] = [
	rule({
		id: '00000000-0000-4000-8000-000000000201',
		resourceId: 'projects',
		resourceType: 'folder',
		protectionMode: 'recursive',
		displayName: 'プロジェクト',
		ancestorIds: ['root'],
	}),
	rule({
		id: '00000000-0000-4000-8000-000000000202',
		resourceId: 'contract',
		displayName: '契約書.pdf',
		ancestorIds: ['projects', 'root'],
	}),
];

function buildInput(overrides: Partial<BuildAuthRequestViewInput> = {}): BuildAuthRequestViewInput {
	const impact = evaluateDeletionImpact({
		targets: [
			{
				target: { accountId: ACCOUNT, resourceId: 'root', resourceType: 'folder' },
				ancestors: { ancestorIds: [], complete: true, source: 'screen', recordedAt: null },
			},
			{
				target: { accountId: ACCOUNT, resourceId: 'memo', resourceType: 'file' },
				ancestors: { ancestorIds: ['other'], complete: true, source: 'screen', recordedAt: null },
			},
		],
		rules: RULES,
	});
	return {
		requestId: REQUEST_ID,
		operation: 'PERMANENT_DELETE',
		account: { accountId: ACCOUNT, email: 'user@example.com' },
		drive: { kind: 'MY_DRIVE', name: null },
		targetNames: new Map([
			['root', 'マイドライブ直下'],
			['memo', 'メモ.txt'],
		]),
		impact,
		rules: RULES,
		...overrides,
	};
}

describe('buildAuthRequestView', () => {
	it('影響判定から件数・対象・適用ルール・間接的な影響を組み立てる', () => {
		const result = buildAuthRequestView(buildInput());
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const { view } = result;
		expect(view.totalCount).toBe(2);
		expect(view.protectedCount).toBe(1);
		expect(view.possiblyProtectedCount).toBe(0);
		expect(view.targets).toEqual([
			{
				resourceId: 'root',
				name: 'マイドライブ直下',
				resourceType: 'folder',
				protected: true,
				possiblyProtected: false,
			},
			{
				resourceId: 'memo',
				name: 'メモ.txt',
				resourceType: 'file',
				protected: false,
				possiblyProtected: false,
			},
		]);
		expect(view.rules.map((applied) => [applied.displayName, applied.basis])).toEqual([
			['プロジェクト', 'DESCENDANT'],
			['契約書.pdf', 'DESCENDANT'],
		]);
		expect(view.affectedProtectedResources.map((affected) => affected.resourceId)).toEqual([
			'projects',
			'contract',
		]);
		expect(view.authMethod).toBe('password');
	});

	it('直接保護・継承保護の根拠を区別する', () => {
		const impact = evaluateDeletionImpact({
			targets: [
				{
					target: { accountId: ACCOUNT, resourceId: 'contract', resourceType: 'file' },
					ancestors: {
						ancestorIds: ['projects', 'root'],
						complete: true,
						source: 'screen',
						recordedAt: null,
					},
				},
			],
			rules: RULES,
		});
		const result = buildAuthRequestView(
			buildInput({ impact, targetNames: new Map([['contract', '契約書.pdf']]) }),
		);
		expect(result.ok && result.view.rules.map((applied) => applied.basis)).toEqual([
			'DIRECT',
			'INHERITED',
		]);
	});

	it('所属フォルダを読み取れない画面からの削除では保護対象の可能性がある対象を示す（要件 10.4）', () => {
		const impact = evaluateDeletionImpact({
			targets: [
				{
					target: { accountId: ACCOUNT, resourceId: 'memo', resourceType: 'file' },
					ancestors: null,
					folderUnobservable: true,
				},
			],
			rules: RULES,
		});
		const result = buildAuthRequestView(
			buildInput({ impact, targetNames: new Map([['memo', 'メモ.txt']]) }),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.view).toMatchObject({
			totalCount: 1,
			protectedCount: 0,
			possiblyProtectedCount: 1,
			targets: [{ resourceId: 'memo', protected: false, possiblyProtected: true }],
			rules: [],
		});
	});

	it('認証を要求しない判定（拒否・許可）では組み立てない（Fail Closed）', () => {
		const denied = evaluateDeletionImpact({ targets: [], rules: RULES });
		expect(buildAuthRequestView(buildInput({ impact: denied }))).toEqual({
			ok: false,
			reason: 'AUTH_NOT_REQUIRED',
		});
	});

	it('対象名が分からない場合は組み立てない', () => {
		expect(buildAuthRequestView(buildInput({ targetNames: new Map() }))).toEqual({
			ok: false,
			reason: 'TARGET_NAME_MISSING',
		});
	});

	it('適用ルールの表示名を引けない場合は組み立てない', () => {
		expect(buildAuthRequestView(buildInput({ rules: [] }))).toEqual({
			ok: false,
			reason: 'RULE_NOT_FOUND',
		});
	});

	it('表示内容が検証に通らない場合は組み立てない', () => {
		expect(buildAuthRequestView(buildInput({ requestId: 'not-a-uuid' }))).toEqual({
			ok: false,
			reason: 'INVALID_VIEW',
		});
	});
});
