/**
 * 保護状態の判定（要件 5章、FR-003、FR-028、10.4、11.6）。
 *
 * 操作対象リソースとその祖先チェーン、保護ルール（保護対象）から
 * DIRECT・INHERITED・UNPROTECTED・UNKNOWN を判定し、判定理由を構造化して返す。
 *
 * - 副作用のない純粋関数。chrome API・ストレージ・DOM・時刻・乱数に依存しない
 * - 祖先チェーンの記録・照合（要件 10.3）は呼び出し側（#38）の責務で、ここでは結果を引数で受け取る
 * - 入力が不正・判定不能な場合は UNKNOWN を返し、UNPROTECTED にしない（Fail Closed）
 * - 処理時間の計測と保護判定ログ（FR-028）の記録は呼び出し側で行う
 */
import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import { IdentifierSchema, TimestampSchema } from '@/src/schemas/common';
import type { ProtectionMode, ProtectionStatus, ResourceType } from '@/src/schemas/enums';
import { ProtectedResourceSchema, type ProtectedResource } from '@/src/schemas/protected-resource';

/**
 * 判定対象のリソース種別（要件 10.2）。
 * ショートカットは参照先とは別個のリソースとして扱う（要件 5.7、AC-015）。
 */
export const TARGET_RESOURCE_TYPES = ['file', 'folder', 'shortcut', 'drive'] as const;
export const TargetResourceTypeSchema = z.enum(TARGET_RESOURCE_TYPES);
export type TargetResourceType = z.infer<typeof TargetResourceTypeSchema>;

/** 判定対象リソース。resourceId はそのリソース自身の ID（ショートカットなら参照先ではなくショートカットの ID） */
export const ProtectionTargetSchema = z.object({
	accountId: IdentifierSchema,
	resourceId: IdentifierSchema,
	resourceType: TargetResourceTypeSchema,
});
export type ProtectionTarget = z.infer<typeof ProtectionTargetSchema>;

/** 祖先情報の取得元（要件 FR-028）。screen は画面のパンくず等、record は記録済みの祖先チェーン */
export const ANCESTOR_SOURCES = ['screen', 'record'] as const;
export const AncestorSourceSchema = z.enum(ANCESTOR_SOURCES);
export type AncestorSource = z.infer<typeof AncestorSourceSchema>;

/**
 * 判定対象の祖先チェーン。
 * ancestorIds は直近の親から順に並べる（共有ドライブ配下なら共有ドライブの ID も含める）。
 * 深さに固定の上限は設けない（要件 FR-003）。
 */
export const AncestorChainSchema = z.object({
	ancestorIds: z.array(IdentifierSchema),
	complete: z.boolean(),
	source: AncestorSourceSchema,
	recordedAt: TimestampSchema.nullable(),
});
export type AncestorChain = z.infer<typeof AncestorChainSchema>;

/**
 * 判定入力。ancestors が null の場合は祖先情報を取得できなかったことを表す
 * （検索結果・最近使用したアイテム等から操作された場合、要件 10.4）。
 */
export const ProtectionEvaluationInputSchema = z.object({
	target: ProtectionTargetSchema,
	ancestors: AncestorChainSchema.nullable(),
	rules: z.array(ProtectedResourceSchema),
});
export type ProtectionEvaluationInput = z.infer<typeof ProtectionEvaluationInputSchema>;

/** 適用された保護ルール（要件 5.2：全ルールを内部的に保持する） */
export type AppliedRule = {
	ruleId: string;
	resourceId: string;
	resourceType: ResourceType;
	protectionMode: ProtectionMode;
	basis: 'DIRECT' | 'INHERITED';
	/** 継承元の祖先の深さ（直近の親が 1）。直接保護は 0 */
	ancestorDepth: number;
};

/** 個別保護・階層継承の判定結果。UNDETERMINED は判定できなかったことを表す */
export type RuleCheckResult = 'MATCHED' | 'NOT_MATCHED' | 'UNDETERMINED';

/** 祖先リソースの確認結果 */
export type AncestorCheckResult = 'COMPLETE' | 'INCOMPLETE' | 'UNAVAILABLE' | 'INVALID';

/** 最終判定の理由 */
export const PROTECTION_REASON_CODES = [
	'DIRECT_RULE_MATCHED',
	'INHERITED_RULE_MATCHED',
	'NO_RULE_MATCHED',
	'ANCESTORS_UNAVAILABLE',
	'ANCESTORS_INCOMPLETE',
	'HIERARCHY_INCONSISTENT',
	'RESOURCE_TYPE_MISMATCH',
	'INVALID_INPUT',
] as const;
export type ProtectionReasonCode = (typeof PROTECTION_REASON_CODES)[number];

/** 判定結果と判定理由（要件 FR-028 の項目のうち、純粋関数で決まるもの） */
export type ProtectionEvaluation = {
	/** 最終判定。直接保護と継承保護が重なる場合は DIRECT を優先する */
	status: ProtectionStatus;
	reasonCode: ProtectionReasonCode;
	/** UNKNOWN の場合の標準エラーコード */
	errorCode: ErrorCode | null;
	/** 判定対象リソース。入力が不正で特定できない場合は null */
	target: ProtectionTarget | null;
	/** 適用された全保護ルール。直接保護を先頭に、継承は近い祖先から順に並べる */
	appliedRules: AppliedRule[];
	directResult: RuleCheckResult;
	inheritanceResult: RuleCheckResult;
	ancestorCheck: AncestorCheckResult;
	ancestorSource: AncestorSource | null;
	ancestorsRecordedAt: string | null;
};

/**
 * 保護状態を判定する。入力は Zod で検証し、不正な場合は例外を投げずに UNKNOWN を返す。
 */
export function evaluateProtection(input: unknown): ProtectionEvaluation {
	const parsed = ProtectionEvaluationInputSchema.safeParse(input);
	if (!parsed.success) {
		return {
			status: 'UNKNOWN',
			reasonCode: 'INVALID_INPUT',
			errorCode: 'PROTECTION_UNKNOWN',
			target: null,
			appliedRules: [],
			directResult: 'UNDETERMINED',
			inheritanceResult: 'UNDETERMINED',
			ancestorCheck: 'UNAVAILABLE',
			ancestorSource: null,
			ancestorsRecordedAt: null,
		};
	}

	const { target, ancestors } = parsed.data;
	// 保護対象はアカウント単位で分離する（要件 5.3）
	const rules = parsed.data.rules.filter((rule) => rule.accountId === target.accountId);

	const base = {
		target,
		ancestorSource: ancestors?.source ?? null,
		ancestorsRecordedAt: ancestors?.recordedAt ?? null,
	};

	const direct = matchDirectRules(target, rules);
	if (direct.typeMismatch) {
		// 同じ ID で種別が食い違う場合は対象を特定できないため判定不能とする
		return {
			...base,
			status: 'UNKNOWN',
			reasonCode: 'RESOURCE_TYPE_MISMATCH',
			errorCode: 'PROTECTION_UNKNOWN',
			appliedRules: [],
			directResult: 'UNDETERMINED',
			inheritanceResult: 'UNDETERMINED',
			ancestorCheck: ancestors === null ? 'UNAVAILABLE' : toAncestorCheck(ancestors),
		};
	}
	const directResult: RuleCheckResult = direct.applied.length > 0 ? 'MATCHED' : 'NOT_MATCHED';

	if (ancestors === null) {
		return finalize({
			...base,
			direct: direct.applied,
			inherited: [],
			directResult,
			inheritanceResult: 'UNDETERMINED',
			ancestorCheck: 'UNAVAILABLE',
			undeterminedReason: 'ANCESTORS_UNAVAILABLE',
		});
	}

	if (!isConsistentChain(target.resourceId, ancestors.ancestorIds)) {
		// 祖先の重複・自己参照は階層情報の破損を示すため、どのルールも信頼しない
		return {
			...base,
			status: 'UNKNOWN',
			reasonCode: 'HIERARCHY_INCONSISTENT',
			errorCode: 'HIERARCHY_UNRESOLVED',
			appliedRules: [],
			directResult: 'UNDETERMINED',
			inheritanceResult: 'UNDETERMINED',
			ancestorCheck: 'INVALID',
		};
	}

	const inherited = matchInheritedRules(ancestors.ancestorIds, rules);
	const inheritanceResult: RuleCheckResult =
		inherited.length > 0 ? 'MATCHED' : ancestors.complete ? 'NOT_MATCHED' : 'UNDETERMINED';

	return finalize({
		...base,
		direct: direct.applied,
		inherited,
		directResult,
		inheritanceResult,
		ancestorCheck: toAncestorCheck(ancestors),
		undeterminedReason: 'ANCESTORS_INCOMPLETE',
	});
}

function matchDirectRules(
	target: ProtectionTarget,
	rules: ProtectedResource[],
): { applied: AppliedRule[]; typeMismatch: boolean } {
	const applied: AppliedRule[] = [];
	let typeMismatch = false;
	for (const rule of rules) {
		if (rule.resourceId !== target.resourceId) continue;
		if (rule.resourceType !== target.resourceType) {
			typeMismatch = true;
			continue;
		}
		applied.push(toAppliedRule(rule, 'DIRECT', 0));
	}
	return { applied, typeMismatch };
}

function matchInheritedRules(ancestorIds: string[], rules: ProtectedResource[]): AppliedRule[] {
	// 継承するのは再帰保護（フォルダ階層・共有ドライブ）のみ（要件 5.1）
	const recursiveRulesById = new Map<string, ProtectedResource[]>();
	for (const rule of rules) {
		if (rule.protectionMode !== 'recursive') continue;
		const list = recursiveRulesById.get(rule.resourceId) ?? [];
		list.push(rule);
		recursiveRulesById.set(rule.resourceId, list);
	}

	const applied: AppliedRule[] = [];
	ancestorIds.forEach((ancestorId, index) => {
		for (const rule of recursiveRulesById.get(ancestorId) ?? []) {
			applied.push(toAppliedRule(rule, 'INHERITED', index + 1));
		}
	});
	return applied;
}

function isConsistentChain(targetResourceId: string, ancestorIds: string[]): boolean {
	const seen = new Set<string>();
	for (const id of ancestorIds) {
		if (id === targetResourceId || seen.has(id)) return false;
		seen.add(id);
	}
	return true;
}

function toAncestorCheck(ancestors: AncestorChain): AncestorCheckResult {
	return ancestors.complete ? 'COMPLETE' : 'INCOMPLETE';
}

function toAppliedRule(
	rule: ProtectedResource,
	basis: AppliedRule['basis'],
	ancestorDepth: number,
): AppliedRule {
	return {
		ruleId: rule.id,
		resourceId: rule.resourceId,
		resourceType: rule.resourceType,
		protectionMode: rule.protectionMode,
		basis,
		ancestorDepth,
	};
}

/**
 * 最終判定を決める。いずれかのルールで保護されれば保護する（要件 5.4）。
 * 保護が見つからず、祖先情報が欠けている場合は UNKNOWN とする（UNPROTECTED にしない）。
 */
function finalize(params: {
	target: ProtectionTarget;
	direct: AppliedRule[];
	inherited: AppliedRule[];
	directResult: RuleCheckResult;
	inheritanceResult: RuleCheckResult;
	ancestorCheck: AncestorCheckResult;
	ancestorSource: AncestorSource | null;
	ancestorsRecordedAt: string | null;
	undeterminedReason: 'ANCESTORS_UNAVAILABLE' | 'ANCESTORS_INCOMPLETE';
}): ProtectionEvaluation {
	const { direct, inherited, undeterminedReason, ...rest } = params;
	const appliedRules = [...direct, ...inherited];

	if (direct.length > 0) {
		return {
			...rest,
			status: 'DIRECT',
			reasonCode: 'DIRECT_RULE_MATCHED',
			errorCode: null,
			appliedRules,
		};
	}
	if (inherited.length > 0) {
		return {
			...rest,
			status: 'INHERITED',
			reasonCode: 'INHERITED_RULE_MATCHED',
			errorCode: null,
			appliedRules,
		};
	}
	if (rest.inheritanceResult === 'UNDETERMINED') {
		return {
			...rest,
			status: 'UNKNOWN',
			reasonCode: undeterminedReason,
			errorCode: 'HIERARCHY_UNRESOLVED',
			appliedRules,
		};
	}
	return {
		...rest,
		status: 'UNPROTECTED',
		reasonCode: 'NO_RULE_MATCHED',
		errorCode: null,
		appliedRules,
	};
}
