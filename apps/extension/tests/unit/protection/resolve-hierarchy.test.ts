import type { ScreenContext } from '@/src/messaging/message-contract';
import type { ProtectionTarget } from '@/src/protection/evaluate-protection';
import {
	buildAncestorRecord,
	compareAncestorChains,
	detectAncestorDiscrepancies,
	evaluateDeletionOnScreen,
	observeAncestorsOnScreen,
	resolveTargetAncestors,
} from '@/src/protection/resolve-hierarchy';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { describe, expect, it } from 'vitest';

/**
 * フィクスチャの階層（マイドライブ）: root > parent > child > protected-file
 * 画面情報は Drive Adapter が抽出した ScreenContext を想定した値で与える。
 */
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

function screen(overrides: Partial<ScreenContext> = {}): ScreenContext {
	return {
		viewType: 'FOLDER',
		currentFolderId: 'child',
		breadcrumbIds: ['parent', 'root'],
		breadcrumbComplete: true,
		...overrides,
	};
}

function target(
	overrides: Partial<ProtectionTarget> & Pick<ProtectionTarget, 'resourceId'>,
): ProtectionTarget {
	return { accountId: ACCOUNT, resourceType: 'file', ...overrides };
}

const protectedFile = () =>
	rule({ resourceId: 'protected-file', ancestorIds: ['child', 'parent', 'root'] });

const recursiveFolder = (resourceId: string, ancestorIds: string[]) =>
	rule({ resourceId, resourceType: 'folder', protectionMode: 'recursive', ancestorIds });

describe('observeAncestorsOnScreen', () => {
	it('一覧のリソースは表示中フォルダとパンくずを祖先とする', () => {
		expect(observeAncestorsOnScreen(screen(), 'file-1')).toEqual({
			status: 'OBSERVED',
			placement: 'LISTED',
			ancestors: { ancestorIds: ['child', 'parent', 'root'], complete: true },
		});
	});

	it('表示中フォルダそのものはパンくずを祖先とする', () => {
		expect(observeAncestorsOnScreen(screen(), 'child')).toEqual({
			status: 'OBSERVED',
			placement: 'CURRENT_FOLDER',
			ancestors: { ancestorIds: ['parent', 'root'], complete: true },
		});
	});

	it('パンくず上のフォルダはそれより上のパンくずを祖先とする', () => {
		expect(observeAncestorsOnScreen(screen(), 'parent')).toEqual({
			status: 'OBSERVED',
			placement: 'BREADCRUMB',
			ancestors: { ancestorIds: ['root'], complete: true },
		});
	});

	it('パンくずがルートまで取得できない場合は不完全とする', () => {
		const result = observeAncestorsOnScreen(screen({ breadcrumbComplete: false }), 'file-1');
		expect(result).toMatchObject({ ancestors: { complete: false } });
	});

	it.each(['SEARCH', 'RECENT', 'STARRED', 'SHARED_WITH_ME', 'TRASH'] as const)(
		'%s 画面では所属フォルダを読み取れない',
		(viewType) => {
			expect(observeAncestorsOnScreen(screen({ viewType }), 'file-1')).toEqual({
				status: 'UNOBSERVABLE',
				reason: 'VIEW_WITHOUT_FOLDER',
			});
		},
	);

	it('画面種別を認識できない（OTHER）場合は所属フォルダ不明と区別する', () => {
		expect(observeAncestorsOnScreen(screen({ viewType: 'OTHER' }), 'file-1')).toEqual({
			status: 'UNOBSERVABLE',
			reason: 'VIEW_UNRECOGNIZED',
		});
	});

	it('表示中フォルダを特定できない場合は判定できない', () => {
		expect(observeAncestorsOnScreen(screen({ currentFolderId: null }), 'file-1')).toEqual({
			status: 'UNOBSERVABLE',
			reason: 'CURRENT_FOLDER_UNKNOWN',
		});
	});

	it.each([
		['表示中フォルダがパンくずに含まれる（循環）', ['child', 'root']],
		['パンくずが重複する', ['parent', 'parent']],
	])('%s場合は観測結果を信頼しない', (_label, breadcrumbIds) => {
		expect(observeAncestorsOnScreen(screen({ breadcrumbIds }), 'file-1')).toEqual({
			status: 'UNOBSERVABLE',
			reason: 'OBSERVATION_INCONSISTENT',
		});
	});
});

describe('resolveTargetAncestors', () => {
	it('画面から得た祖先チェーンを取得元 screen として返す', () => {
		expect(resolveTargetAncestors(screen(), target({ resourceId: 'file-1' }))).toEqual({
			status: 'RESOLVED',
			target: target({ resourceId: 'file-1' }),
			placement: 'LISTED',
			ancestors: {
				ancestorIds: ['child', 'parent', 'root'],
				complete: true,
				source: 'screen',
				recordedAt: null,
			},
		});
	});

	it('所属フォルダを判定できない画面では HIERARCHY_UNRESOLVED を返す', () => {
		expect(
			resolveTargetAncestors(screen({ viewType: 'SEARCH' }), target({ resourceId: 'file-1' })),
		).toMatchObject({
			status: 'UNRESOLVED',
			reason: 'VIEW_WITHOUT_FOLDER',
			errorCode: 'HIERARCHY_UNRESOLVED',
			ancestors: null,
		});
	});
});

describe('evaluateDeletionOnScreen', () => {
	describe('間接削除（FR-006）', () => {
		it('操作対象が保護対象の記録済み祖先チェーンに含まれる場合は保護対象として扱う', () => {
			// root を表示中に、その中の parent フォルダを削除する
			const result = evaluateDeletionOnScreen({
				screen: screen({ currentFolderId: 'root', breadcrumbIds: [] }),
				targets: [target({ resourceId: 'parent', resourceType: 'folder' })],
				rules: [protectedFile()],
			});
			expect(result.impact.decision).toBe('REQUIRE_AUTH');
			expect(result.impact.items[0]).toMatchObject({
				status: 'PROTECTED',
				reasonCode: 'DESCENDANT_PROTECTED',
				indirectResult: 'MATCHED',
				indirectlyAffected: [{ resourceId: 'protected-file', depthFromTarget: 2 }],
			});
		});

		it('パンくずから祖先フォルダを削除する場合も間接削除として扱う', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen(),
				targets: [target({ resourceId: 'parent', resourceType: 'folder' })],
				rules: [protectedFile()],
			});
			expect(result.resolutions[0]).toMatchObject({
				placement: 'BREADCRUMB',
				ancestors: { ancestorIds: ['root'] },
			});
			expect(result.impact.decision).toBe('REQUIRE_AUTH');
		});

		it('保護対象を含まないフォルダの削除は許可する', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen(),
				targets: [target({ resourceId: 'other-folder', resourceType: 'folder' })],
				rules: [protectedFile()],
			});
			expect(result.impact.decision).toBe('ALLOW');
		});
	});

	describe('継承保護（FR-003）', () => {
		it('表示中フォルダが再帰保護されていれば一覧のリソースは継承保護になる', () => {
			const folderRule = recursiveFolder('child', ['parent', 'root']);
			const result = evaluateDeletionOnScreen({
				screen: screen(),
				targets: [target({ resourceId: 'file-1' })],
				rules: [folderRule],
			});
			expect(result.impact.decision).toBe('REQUIRE_AUTH');
			expect(result.impact.items[0]?.protection).toMatchObject({
				status: 'INHERITED',
				ancestorSource: 'screen',
				appliedRules: [{ ruleId: folderRule.id, basis: 'INHERITED', ancestorDepth: 1 }],
			});
		});

		it('パンくずに再帰保護のフォルダが含まれれば継承保護になる', () => {
			const folderRule = recursiveFolder('parent', ['root']);
			const result = evaluateDeletionOnScreen({
				screen: screen(),
				targets: [target({ resourceId: 'file-1' })],
				rules: [folderRule],
			});
			expect(result.impact.items[0]?.protection).toMatchObject({
				status: 'INHERITED',
				appliedRules: [{ ruleId: folderRule.id, ancestorDepth: 2 }],
			});
		});

		it('self 保護のフォルダは継承しない', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen(),
				targets: [target({ resourceId: 'file-1' })],
				rules: [
					rule({
						resourceId: 'child',
						resourceType: 'folder',
						protectionMode: 'self',
						ancestorIds: ['parent', 'root'],
					}),
				],
			});
			expect(result.impact.decision).toBe('ALLOW');
		});

		it('パンくずが不完全で保護が見つからない場合は判定不能とする', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen({ breadcrumbIds: ['parent'], breadcrumbComplete: false }),
				targets: [target({ resourceId: 'file-1' })],
				rules: [],
			});
			expect(result.impact.decision).toBe('DENY');
			expect(result.impact.items[0]?.protection).toMatchObject({
				status: 'UNKNOWN',
				reasonCode: 'ANCESTORS_INCOMPLETE',
				errorCode: 'HIERARCHY_UNRESOLVED',
			});
		});
	});

	describe('所属フォルダを読み取れない画面（要件 10.4）', () => {
		const folderless = (viewType: ScreenContext['viewType']) =>
			screen({ viewType, currentFolderId: null, breadcrumbIds: [], breadcrumbComplete: false });

		it.each(['SEARCH', 'RECENT', 'STARRED'] as const)(
			'%s 画面で継承しうる保護があれば、拒否ではなく認証を要求する',
			(viewType) => {
				const result = evaluateDeletionOnScreen({
					screen: folderless(viewType),
					targets: [target({ resourceId: 'file-1' })],
					rules: [protectedFile(), recursiveFolder('child', ['parent', 'root'])],
				});
				expect(result.impact).toMatchObject({
					decision: 'REQUIRE_AUTH',
					reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
					protectedCount: 0,
					possiblyProtectedCount: 1,
					unknownCount: 0,
				});
				expect(result.impact.items[0]).toMatchObject({
					status: 'POSSIBLY_PROTECTED',
					reasonCode: 'TARGET_FOLDER_UNOBSERVABLE',
					protection: { status: 'UNKNOWN', reasonCode: 'FOLDER_UNOBSERVABLE' },
				});
				expect(result.resolutions[0]).toMatchObject({
					status: 'UNRESOLVED',
					reason: 'VIEW_WITHOUT_FOLDER',
				});
			},
		);

		it('継承しうる保護（再帰保護）がアカウントになければ通常どおり非保護として許可する', () => {
			const result = evaluateDeletionOnScreen({
				screen: folderless('SEARCH'),
				targets: [target({ resourceId: 'file-1' })],
				rules: [
					protectedFile(),
					// 別アカウントの再帰保護は継承の根拠にならない
					{ ...recursiveFolder('child', ['parent', 'root']), accountId: 'account-2' },
				],
			});
			expect(result.impact.decision).toBe('ALLOW');
			expect(result.impact.items[0]).toMatchObject({
				status: 'UNPROTECTED',
				protection: {
					status: 'UNPROTECTED',
					reasonCode: 'NO_INHERITABLE_RULE',
					inheritanceResult: 'NOT_MATCHED',
					ancestorCheck: 'UNAVAILABLE',
				},
			});
		});

		it('対象そのものが保護対象なら直接保護として認証を要求する', () => {
			const result = evaluateDeletionOnScreen({
				screen: folderless('SEARCH'),
				targets: [target({ resourceId: 'protected-file' })],
				rules: [protectedFile(), recursiveFolder('child', ['parent', 'root'])],
			});
			expect(result.impact).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTED_TARGET_INCLUDED',
				protectedCount: 1,
			});
			expect(result.impact.items[0]?.protection.status).toBe('DIRECT');
		});

		it('保護対象の記録済み祖先チェーンに含まれるフォルダは間接削除として保護対象にする', () => {
			const result = evaluateDeletionOnScreen({
				screen: folderless('SEARCH'),
				targets: [target({ resourceId: 'parent', resourceType: 'folder' })],
				rules: [protectedFile(), recursiveFolder('other', ['root'])],
			});
			expect(result.impact.decision).toBe('REQUIRE_AUTH');
			expect(result.impact.items[0]).toMatchObject({
				status: 'PROTECTED',
				reasonCode: 'DESCENDANT_PROTECTED',
			});
		});

		it('保護対象の記録済み祖先チェーンが壊れていれば判定不能として拒否する', () => {
			const result = evaluateDeletionOnScreen({
				screen: folderless('SEARCH'),
				targets: [target({ resourceId: 'parent', resourceType: 'folder' })],
				rules: [
					rule({ resourceId: 'protected-file', ancestorIds: ['child', 'parent', 'child'] }),
					recursiveFolder('other', ['root']),
				],
			});
			expect(result.impact.decision).toBe('DENY');
			expect(result.impact.items[0]?.reasonCode).toBe('RECORDED_HIERARCHY_INCONSISTENT');
		});

		it('一括操作に保護対象の可能性がある対象と非保護が混在すれば操作全体に認証を要求する', () => {
			const result = evaluateDeletionOnScreen({
				screen: folderless('SEARCH'),
				targets: [target({ resourceId: 'protected-file' }), target({ resourceId: 'file-1' })],
				rules: [protectedFile(), recursiveFolder('child', ['parent', 'root'])],
			});
			expect(result.impact).toMatchObject({
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTED_TARGET_INCLUDED',
				protectedCount: 1,
				possiblyProtectedCount: 1,
			});
		});

		it('画面種別を認識できない（OTHER）場合は判定不能として拒否する', () => {
			const result = evaluateDeletionOnScreen({
				screen: folderless('OTHER'),
				targets: [target({ resourceId: 'file-1' })],
				rules: [],
			});
			expect(result.impact.decision).toBe('DENY');
			expect(result.impact.items[0]).toMatchObject({
				status: 'UNKNOWN',
				errorCode: 'HIERARCHY_UNRESOLVED',
			});
			expect(result.resolutions[0]).toMatchObject({ reason: 'VIEW_UNRECOGNIZED' });
		});

		it('フォルダ画面で表示中フォルダを特定できない場合は、再帰保護がなくても判定不能として拒否する', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen({ currentFolderId: null }),
				targets: [target({ resourceId: 'file-1' })],
				rules: [],
			});
			expect(result.impact.decision).toBe('DENY');
			expect(result.resolutions[0]).toMatchObject({ reason: 'CURRENT_FOLDER_UNKNOWN' });
		});
	});

	describe('循環・不正な入力', () => {
		it('パンくずが循環している場合は判定不能として拒否する', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen({ breadcrumbIds: ['parent', 'child'] }),
				targets: [target({ resourceId: 'file-1' })],
				rules: [],
			});
			expect(result.impact.decision).toBe('DENY');
			expect(result.resolutions[0]).toMatchObject({
				status: 'UNRESOLVED',
				reason: 'OBSERVATION_INCONSISTENT',
			});
		});

		it('保護対象の記録済み祖先チェーンが循環している場合は判定不能として拒否する', () => {
			const result = evaluateDeletionOnScreen({
				screen: screen({ currentFolderId: 'root', breadcrumbIds: [] }),
				targets: [target({ resourceId: 'parent', resourceType: 'folder' })],
				rules: [rule({ resourceId: 'protected-file', ancestorIds: ['child', 'parent', 'child'] })],
			});
			expect(result.impact.decision).toBe('DENY');
			expect(result.impact.items[0]?.reasonCode).toBe('RECORDED_HIERARCHY_INCONSISTENT');
		});

		it('入力が不正な場合は例外を投げずに拒否する', () => {
			const result = evaluateDeletionOnScreen({ screen: { viewType: 'FOLDER' }, targets: [] });
			expect(result.impact.decision).toBe('DENY');
			expect(result.impact.reasonCode).toBe('INVALID_INPUT');
			expect(result.resolutions).toEqual([]);
		});
	});
});

describe('buildAncestorRecord', () => {
	it('登録するリソースの祖先チェーン（ルートまで）を返す', () => {
		expect(buildAncestorRecord(screen(), 'file-1')).toEqual({
			ancestorIds: ['child', 'parent', 'root'],
			ancestorsComplete: true,
			unobservableReason: null,
		});
	});

	it('パンくずが途中までなら取得できた範囲を不完全として返す', () => {
		expect(
			buildAncestorRecord(
				screen({ breadcrumbIds: ['parent'], breadcrumbComplete: false }),
				'child',
			),
		).toEqual({ ancestorIds: ['parent'], ancestorsComplete: false, unobservableReason: null });
	});

	it('画面から取得できない場合は空の不完全な祖先チェーンと理由を返す', () => {
		expect(buildAncestorRecord(screen({ viewType: 'STARRED' }), 'file-1')).toEqual({
			ancestorIds: [],
			ancestorsComplete: false,
			unobservableReason: 'VIEW_WITHOUT_FOLDER',
		});
	});
});

describe('compareAncestorChains', () => {
	const chain = (ancestorIds: string[], complete = true) => ({ ancestorIds, complete });

	it.each([
		['完全な祖先が一致', chain(['a', 'root']), chain(['a', 'root']), 'MATCH'],
		['不完全な観測が記録の範囲内で一致', chain(['a', 'root']), chain(['a'], false), 'MATCH'],
		['途中の祖先が異なる', chain(['a', 'root']), chain(['b', 'root']), 'MISMATCH'],
		['完全な記録より観測の方が深い', chain(['a', 'root']), chain(['a', 'x', 'root']), 'MISMATCH'],
		['完全な観測より記録の方が深い', chain(['a', 'x', 'root']), chain(['a', 'root']), 'MISMATCH'],
		[
			'不完全な観測が完全な記録より深い',
			chain(['a', 'root']),
			chain(['a', 'root', 'x'], false),
			'MISMATCH',
		],
		[
			'不完全な記録を完全な観測で補える',
			chain(['a'], false),
			chain(['a', 'root']),
			'RECORD_EXTENDABLE',
		],
		['未記録を観測で補える', chain([], false), chain(['a'], false), 'RECORD_EXTENDABLE'],
		['不完全同士で観測の方が浅い', chain(['a', 'b'], false), chain(['a'], false), 'MATCH'],
	] as const)('%s', (_label, recorded, observed, expected) => {
		expect(
			compareAncestorChains(
				{ ancestorIds: [...recorded.ancestorIds], complete: recorded.complete },
				{ ancestorIds: [...observed.ancestorIds], complete: observed.complete },
			),
		).toBe(expected);
	});
});

describe('detectAncestorDiscrepancies（要件 10.3）', () => {
	const detect = (rules: ProtectedResource[], screenOverrides: Partial<ScreenContext> = {}) =>
		detectAncestorDiscrepancies({
			accountId: ACCOUNT,
			screen: screen(screenOverrides),
			listedResourceIds: ['protected-file', 'file-1'],
			rules,
		});

	it('記録と画面が一致すれば相違なし', () => {
		const fileRule = protectedFile();
		expect(detect([fileRule])).toEqual({
			status: 'CHECKED',
			checkedRuleIds: [fileRule.id],
			discrepancies: [],
		});
	});

	it('一覧に表示された保護対象の祖先が記録と異なれば再確認を求める', () => {
		// 記録上は other > root の下にあったが、画面では child > parent > root の下に表示された
		const moved = rule({ resourceId: 'protected-file', ancestorIds: ['other', 'root'] });
		const result = detect([moved]);
		expect(result).toMatchObject({
			status: 'CHECKED',
			discrepancies: [
				{
					ruleId: moved.id,
					kind: 'MISMATCH',
					action: 'RECONFIRM',
					observedResourceId: 'protected-file',
					recorded: { ancestorIds: ['other', 'root'], complete: true },
					proposed: { ancestorIds: ['child', 'parent', 'root'], complete: true },
				},
			],
		});
	});

	it('不完全な記録は画面の祖先で更新を提案する', () => {
		const partial = rule({
			resourceId: 'protected-file',
			ancestorIds: ['child'],
			ancestorsComplete: false,
		});
		expect(detect([partial])).toMatchObject({
			discrepancies: [
				{
					kind: 'RECORD_EXTENDABLE',
					action: 'UPDATE_RECORD',
					proposed: { ancestorIds: ['child', 'parent', 'root'], complete: true },
				},
			],
		});
	});

	it('保護対象が表示されず祖先フォルダを表示している場合は、その上の祖先を照合する', () => {
		// 保護フォルダ deep は child の下にあると記録されているが、child の祖先が変わっている
		const deep = rule({
			resourceId: 'deep',
			resourceType: 'folder',
			protectionMode: 'recursive',
			ancestorIds: ['child', 'old-parent', 'root'],
		});
		expect(detect([deep])).toMatchObject({
			discrepancies: [
				{
					kind: 'MISMATCH',
					action: 'RECONFIRM',
					observedResourceId: 'child',
					proposed: { ancestorIds: ['child', 'parent', 'root'], complete: true },
				},
			],
		});
	});

	it('表示中フォルダそのものが保護対象なら、パンくずと記録を照合する', () => {
		const folderRule = recursiveFolder('child', ['parent', 'root']);
		expect(detect([folderRule])).toMatchObject({
			checkedRuleIds: [folderRule.id],
			discrepancies: [],
		});
	});

	it('記録済み祖先チェーンが循環していれば再確認を求める', () => {
		const broken = rule({
			resourceId: 'protected-file',
			ancestorIds: ['child', 'protected-file'],
		});
		expect(detect([broken])).toMatchObject({
			discrepancies: [{ kind: 'RECORD_INCONSISTENT', action: 'RECONFIRM' }],
		});
	});

	it('祖先フォルダを起点に、表示されない部分の記録を残して不完全な記録の補完を提案する', () => {
		const partial = rule({
			resourceId: 'deep',
			resourceType: 'folder',
			protectionMode: 'recursive',
			ancestorIds: ['parent-of-deep', 'parent'],
			ancestorsComplete: false,
		});
		expect(detect([partial])).toMatchObject({
			discrepancies: [
				{
					kind: 'RECORD_EXTENDABLE',
					action: 'UPDATE_RECORD',
					observedResourceId: 'parent',
					proposed: { ancestorIds: ['parent-of-deep', 'parent', 'root'], complete: true },
				},
			],
		});
	});

	it('画面に関係しない保護対象と他アカウントの保護対象は照合しない', () => {
		const unrelated = rule({ resourceId: 'elsewhere', ancestorIds: ['x', 'root-2'] });
		const otherAccount = { ...protectedFile(), accountId: 'account-2' };
		expect(detect([unrelated, otherAccount])).toEqual({
			status: 'CHECKED',
			checkedRuleIds: [],
			discrepancies: [],
		});
	});

	it('所属フォルダを判定できない画面では照合しない', () => {
		expect(detect([protectedFile()], { viewType: 'SEARCH' })).toEqual({
			status: 'UNOBSERVABLE',
			reason: 'VIEW_WITHOUT_FOLDER',
		});
	});

	it('入力が不正な場合は INVALID_INPUT を返す', () => {
		expect(detectAncestorDiscrepancies({ accountId: '' })).toEqual({ status: 'INVALID_INPUT' });
	});
});
