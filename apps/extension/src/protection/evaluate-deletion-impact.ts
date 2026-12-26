/**
 * 削除操作の影響判定（要件 FR-006、FR-007、FR-009、7.2、10.4、10.5）。
 *
 * 選択された削除対象ごとに、対象そのものの保護状態（evaluateProtection）と、
 * 対象が保護対象の祖先であるか（間接削除）を判定し、操作全体の制御を決める。
 *
 * - 副作用のない純粋関数。chrome API・ストレージ・DOM・時刻・乱数に依存しない
 * - 間接削除は「操作対象が保護対象の記録済み祖先チェーン（ProtectedResource.ancestorIds）に
 *   含まれるか」で判定する（要件 10.4）。祖先チェーンの記録・照合は呼び出し側（#38）の責務
 * - 共有ドライブ配下の保護対象は、記録済み祖先チェーンに共有ドライブの ID を含む前提とする。
 *   そのため共有ドライブ自体が保護対象でなくても、内部に保護対象があれば保護対象として扱う（FR-009）
 * - 1件でも判定不能があれば操作全体を拒否し、保護対象があれば操作全体に認証を要求する。
 *   一部だけの削除は許可しない（FR-007）
 * - 所属フォルダを画面から読み取れない画面からの削除で、継承保護の有無だけが確定できない対象は
 *   「保護対象の可能性あり」（POSSIBLY_PROTECTED）とし、操作全体に認証を要求する（要件 10.4）
 * - 入力が不正・祖先と子孫の関係を確定できない場合は拒否する（Fail Closed）
 * - 処理時間の計測と保護判定ログ（FR-028）の記録は呼び出し側で行う
 */
import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import {
	AncestorChainSchema,
	evaluateProtection,
	ProtectionTargetSchema,
	type ProtectionEvaluation,
	type ProtectionTarget,
	type RuleCheckResult,
	type TargetResourceType,
} from '@/src/protection/evaluate-protection';
import type { ProtectionMode, ResourceType } from '@/src/schemas/enums';
import { ProtectedResourceSchema, type ProtectedResource } from '@/src/schemas/protected-resource';

/**
 * 削除対象1件。ancestors は対象自身の祖先チェーン（evaluateProtection の入力と同じ）。
 * folderUnobservable は所属フォルダを画面から読み取れない画面からの操作であること（要件 10.4）
 */
export const DeletionTargetInputSchema = z.object({
	target: ProtectionTargetSchema,
	ancestors: AncestorChainSchema.nullable(),
	folderUnobservable: z.boolean().optional(),
});
export type DeletionTargetInput = z.infer<typeof DeletionTargetInputSchema>;

/**
 * 判定入力。targets は1回の操作で選択された全リソース（単一選択なら1件）。
 * rules は保護対象の一覧で、各保護対象の記録済み祖先チェーンを含む。
 */
export const DeletionImpactInputSchema = z.object({
	targets: z.array(DeletionTargetInputSchema).min(1),
	rules: z.array(ProtectedResourceSchema),
});
export type DeletionImpactInput = z.infer<typeof DeletionImpactInputSchema>;

/** 操作全体の制御（要件 7.2）。ALLOW は許可、REQUIRE_AUTH は認証要求、DENY は拒否 */
export type DeletionDecision = 'ALLOW' | 'REQUIRE_AUTH' | 'DENY';

/**
 * 削除対象1件の判定結果。
 * POSSIBLY_PROTECTED は所属フォルダを読み取れないため、継承保護を受けている可能性を否定できないことを表す（要件 10.4）
 */
export type DeletionItemStatus = 'PROTECTED' | 'POSSIBLY_PROTECTED' | 'UNPROTECTED' | 'UNKNOWN';

/** 間接的に影響を受ける保護対象（削除対象の子孫にある保護対象） */
export type AffectedProtectedResource = {
	ruleId: string;
	resourceId: string;
	resourceType: ResourceType;
	protectionMode: ProtectionMode;
	displayName: string;
	/** 削除対象から見た深さ（削除対象の直下が 1） */
	depthFromTarget: number;
	/** 保護対象の祖先チェーンが完全に記録されているか */
	ancestorsComplete: boolean;
};

/** 削除対象1件の判定理由 */
export const DELETION_ITEM_REASON_CODES = [
	'TARGET_PROTECTED',
	'DESCENDANT_PROTECTED',
	'TARGET_PROTECTION_UNKNOWN',
	/** 所属フォルダを読み取れず、継承保護を受けている可能性がある（要件 10.4） */
	'TARGET_FOLDER_UNOBSERVABLE',
	'RECORDED_HIERARCHY_INCONSISTENT',
	'NO_PROTECTED_RESOURCE_AFFECTED',
] as const;
export type DeletionItemReasonCode = (typeof DELETION_ITEM_REASON_CODES)[number];

export type DeletionItemEvaluation = {
	target: ProtectionTarget;
	status: DeletionItemStatus;
	reasonCode: DeletionItemReasonCode;
	errorCode: ErrorCode | null;
	/** 対象そのものの保護判定（直接保護・継承保護） */
	protection: ProtectionEvaluation;
	/** 間接削除の判定結果。UNDETERMINED は祖先と子孫の関係を確定できなかったことを表す */
	indirectResult: RuleCheckResult;
	/** この対象の削除で間接的に影響を受ける保護対象。近いものから順に並べる */
	indirectlyAffected: AffectedProtectedResource[];
	/** 記録済み祖先チェーンが壊れているため関係を確定できなかった保護ルール */
	inconsistentRuleIds: string[];
	/**
	 * 祖先チェーンが不完全なため、間接削除を検知できる範囲が限られる保護ルール（要件 10.5）。
	 * 記録済みの範囲で一致しなかったものだけを含む。利用者への表示に使う
	 */
	incompleteChainRuleIds: string[];
};

/** 操作全体の判定理由 */
export const DELETION_IMPACT_REASON_CODES = [
	'PROTECTED_TARGET_INCLUDED',
	/** 保護対象は確定していないが、所属フォルダを読み取れず保護対象の可能性がある対象を含む（要件 10.4） */
	'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
	'UNKNOWN_TARGET_INCLUDED',
	'NO_PROTECTED_TARGET',
	'INVALID_INPUT',
] as const;
export type DeletionImpactReasonCode = (typeof DELETION_IMPACT_REASON_CODES)[number];

/** 間接的に影響を受ける保護対象（操作全体で重複を除いたもの） */
export type AffectedProtectedResourceSummary = Omit<
	AffectedProtectedResource,
	'depthFromTarget'
> & {
	/** この保護対象に影響する削除対象のリソース ID（選択順） */
	viaTargetResourceIds: string[];
};

/** 操作全体の判定結果。認証画面の表示項目（FR-007）を含む */
export type DeletionImpactEvaluation = {
	decision: DeletionDecision;
	reasonCode: DeletionImpactReasonCode;
	errorCode: ErrorCode | null;
	/** 全選択件数 */
	totalCount: number;
	/** 保護対象件数（対象そのものが保護されているか、子孫に保護対象を含む削除対象の数） */
	protectedCount: number;
	/** 保護対象の可能性がある件数（所属フォルダを読み取れない対象、要件 10.4） */
	possiblyProtectedCount: number;
	/** 判定不能件数 */
	unknownCount: number;
	/** 対象リソースごとの判定結果（選択順） */
	items: DeletionItemEvaluation[];
	/** 間接的に影響を受ける保護対象 */
	affectedProtectedResources: AffectedProtectedResourceSummary[];
};

/** 子孫を持ちうる（他のリソースの祖先になりうる）リソース種別 */
const CONTAINER_TYPES: ReadonlySet<TargetResourceType> = new Set(['folder', 'drive']);

/**
 * 削除操作の影響を判定する。入力は Zod で検証し、不正な場合は例外を投げずに DENY を返す。
 */
export function evaluateDeletionImpact(input: unknown): DeletionImpactEvaluation {
	const parsed = DeletionImpactInputSchema.safeParse(input);
	if (!parsed.success || !isConsistentSelection(parsed.data.targets)) {
		return invalidInput(parsed.success ? parsed.data.targets.length : 0);
	}

	const { targets, rules } = parsed.data;
	const items = targets.map((item) => evaluateItem(item, rules));

	const protectedCount = items.filter((item) => item.status === 'PROTECTED').length;
	const possiblyProtectedCount = items.filter(
		(item) => item.status === 'POSSIBLY_PROTECTED',
	).length;
	const unknownCount = items.filter((item) => item.status === 'UNKNOWN').length;
	const affectedProtectedResources = summarizeAffected(items);
	const common = {
		totalCount: items.length,
		protectedCount,
		possiblyProtectedCount,
		unknownCount,
		items,
		affectedProtectedResources,
	};

	// 判定不能が1件でもあれば、保護対象を含むかどうかに関わらず操作全体を拒否する（要件 7.2、FR-007）
	if (unknownCount > 0) {
		return {
			...common,
			decision: 'DENY',
			reasonCode: 'UNKNOWN_TARGET_INCLUDED',
			errorCode: 'PROTECTION_UNKNOWN',
		};
	}
	if (protectedCount > 0) {
		return {
			...common,
			decision: 'REQUIRE_AUTH',
			reasonCode: 'PROTECTED_TARGET_INCLUDED',
			errorCode: null,
		};
	}
	// 保護対象を含まないと確定できないため、拒否ではなく認証を要求する（要件 10.4）
	if (possiblyProtectedCount > 0) {
		return {
			...common,
			decision: 'REQUIRE_AUTH',
			reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
			errorCode: null,
		};
	}
	return { ...common, decision: 'ALLOW', reasonCode: 'NO_PROTECTED_TARGET', errorCode: null };
}

/**
 * 1回の操作の選択は単一アカウント・重複なしでなければならない。
 * 満たさない場合は対象集合を確定できないため判定不能とする。
 */
function isConsistentSelection(targets: DeletionTargetInput[]): boolean {
	const accountId = targets[0]?.target.accountId;
	const seen = new Set<string>();
	for (const { target } of targets) {
		if (target.accountId !== accountId || seen.has(target.resourceId)) return false;
		seen.add(target.resourceId);
	}
	return true;
}

function invalidInput(totalCount: number): DeletionImpactEvaluation {
	return {
		decision: 'DENY',
		reasonCode: 'INVALID_INPUT',
		errorCode: 'PROTECTION_UNKNOWN',
		totalCount,
		protectedCount: 0,
		possiblyProtectedCount: 0,
		unknownCount: totalCount,
		items: [],
		affectedProtectedResources: [],
	};
}

function evaluateItem(
	item: DeletionTargetInput,
	rules: ProtectedResource[],
): DeletionItemEvaluation {
	const { target } = item;
	const protection = evaluateProtection({
		target,
		ancestors: item.ancestors,
		rules,
		...(item.folderUnobservable === undefined
			? {}
			: { folderUnobservable: item.folderUnobservable }),
	});
	const indirect = matchDescendantRules(
		target,
		rules.filter((rule) => rule.accountId === target.accountId),
	);
	const indirectResult: RuleCheckResult =
		indirect.inconsistentRuleIds.length > 0
			? 'UNDETERMINED'
			: indirect.affected.length > 0
				? 'MATCHED'
				: 'NOT_MATCHED';

	const base = {
		target,
		protection,
		indirectResult,
		indirectlyAffected: indirect.affected,
		inconsistentRuleIds: indirect.inconsistentRuleIds,
		incompleteChainRuleIds: indirect.incompleteChainRuleIds,
	};

	// 所属フォルダを読み取れないこと（FOLDER_UNOBSERVABLE）以外の理由で判定不能なら、保護より優先して拒否する。
	// 影響範囲を確定できないまま認証で許可しない（要件 7.2）
	const folderUnobservable =
		protection.status === 'UNKNOWN' && protection.reasonCode === 'FOLDER_UNOBSERVABLE';
	if (protection.status === 'UNKNOWN' && !folderUnobservable) {
		return {
			...base,
			status: 'UNKNOWN',
			reasonCode: 'TARGET_PROTECTION_UNKNOWN',
			errorCode: protection.errorCode,
		};
	}
	if (indirectResult === 'UNDETERMINED') {
		return {
			...base,
			status: 'UNKNOWN',
			reasonCode: 'RECORDED_HIERARCHY_INCONSISTENT',
			errorCode: 'HIERARCHY_UNRESOLVED',
		};
	}
	if (protection.status === 'DIRECT' || protection.status === 'INHERITED') {
		return { ...base, status: 'PROTECTED', reasonCode: 'TARGET_PROTECTED', errorCode: null };
	}
	if (indirectResult === 'MATCHED') {
		return { ...base, status: 'PROTECTED', reasonCode: 'DESCENDANT_PROTECTED', errorCode: null };
	}
	if (folderUnobservable) {
		return {
			...base,
			status: 'POSSIBLY_PROTECTED',
			reasonCode: 'TARGET_FOLDER_UNOBSERVABLE',
			errorCode: null,
		};
	}
	return {
		...base,
		status: 'UNPROTECTED',
		reasonCode: 'NO_PROTECTED_RESOURCE_AFFECTED',
		errorCode: null,
	};
}

/**
 * 削除対象が保護対象の記録済み祖先チェーンに含まれるかを調べる（要件 10.4）。
 * 保護対象そのもの（直接保護）は evaluateProtection で判定するため対象外とする。
 */
function matchDescendantRules(
	target: ProtectionTarget,
	rules: ProtectedResource[],
): {
	affected: AffectedProtectedResource[];
	inconsistentRuleIds: string[];
	incompleteChainRuleIds: string[];
} {
	const isContainer = CONTAINER_TYPES.has(target.resourceType);
	const affected: AffectedProtectedResource[] = [];
	const inconsistentRuleIds: string[] = [];
	const incompleteChainRuleIds: string[] = [];

	for (const rule of rules) {
		if (rule.resourceId === target.resourceId) continue;

		const index = rule.ancestorIds.indexOf(target.resourceId);
		const chainBroken = !isConsistentChain(rule.resourceId, rule.ancestorIds);
		if (isContainer && chainBroken) {
			// 祖先チェーンの重複・自己参照は記録の破損を示すため、子孫かどうかを確定できない
			inconsistentRuleIds.push(rule.id);
			continue;
		}
		if (index === -1) {
			if (isContainer && !rule.ancestorsComplete) incompleteChainRuleIds.push(rule.id);
			continue;
		}
		if (!isContainer) {
			// ファイル・ショートカットは子孫を持たないため、祖先チェーンに現れるのは矛盾
			inconsistentRuleIds.push(rule.id);
			continue;
		}
		affected.push({
			ruleId: rule.id,
			resourceId: rule.resourceId,
			resourceType: rule.resourceType,
			protectionMode: rule.protectionMode,
			displayName: rule.displayName,
			depthFromTarget: index + 1,
			ancestorsComplete: rule.ancestorsComplete,
		});
	}

	affected.sort((a, b) => a.depthFromTarget - b.depthFromTarget);
	return { affected, inconsistentRuleIds, incompleteChainRuleIds };
}

function isConsistentChain(resourceId: string, ancestorIds: string[]): boolean {
	return !ancestorIds.includes(resourceId) && new Set(ancestorIds).size === ancestorIds.length;
}

function summarizeAffected(items: DeletionItemEvaluation[]): AffectedProtectedResourceSummary[] {
	const byRuleId = new Map<string, AffectedProtectedResourceSummary>();
	for (const item of items) {
		for (const affected of item.indirectlyAffected) {
			const existing = byRuleId.get(affected.ruleId);
			if (existing) {
				existing.viaTargetResourceIds.push(item.target.resourceId);
				continue;
			}
			byRuleId.set(affected.ruleId, {
				ruleId: affected.ruleId,
				resourceId: affected.resourceId,
				resourceType: affected.resourceType,
				protectionMode: affected.protectionMode,
				displayName: affected.displayName,
				ancestorsComplete: affected.ancestorsComplete,
				viaTargetResourceIds: [item.target.resourceId],
			});
		}
	}
	return [...byRuleId.values()];
}
