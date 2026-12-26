import type { DeletionImpactEvaluation } from '@/src/protection/evaluate-deletion-impact';
import {
	type AuthRequestRule,
	type AuthRequestView,
	AuthRequestViewSchema,
	type DriveKind,
} from '@/src/schemas/auth-request';
import type { OperationType } from '@/src/schemas/enums';
import type { ProtectedResource } from '@/src/schemas/protected-resource';

/**
 * 削除操作の影響判定（evaluateDeletionImpact）の結果から、追加認証画面（UI-007）に表示する認証要求を組み立てる。
 *
 * - 副作用のない純粋関数。表示内容は判定結果と保護ルールだけから決める
 * - 認証を要求する判定（REQUIRE_AUTH）以外では組み立てない。拒否すべき操作を認証で許可させない（Fail Closed）
 * - 対象名・ルールを判定結果と突き合わせられない場合は組み立てない。利用者に不正確な内容を示さない
 * - 所属フォルダを読み取れない画面からの削除（要件 10.4）では、保護対象の可能性がある対象を示し、
 *   認証を求める理由を画面で説明できるようにする
 */

export type BuildAuthRequestViewInput = {
	requestId: string;
	operation: OperationType;
	account: { accountId: string; email: string | null };
	drive: { kind: DriveKind; name: string | null };
	/** 画面から取得した対象リソース名（resourceId → 表示名） */
	targetNames: ReadonlyMap<string, string>;
	impact: DeletionImpactEvaluation;
	/** 判定に使った保護ルール。適用ルールの表示名を引くために使う */
	rules: readonly ProtectedResource[];
};

export type BuildAuthRequestViewFailureReason =
	'AUTH_NOT_REQUIRED' | 'TARGET_NAME_MISSING' | 'RULE_NOT_FOUND' | 'INVALID_VIEW';

export type BuildAuthRequestViewResult =
	{ ok: true; view: AuthRequestView } | { ok: false; reason: BuildAuthRequestViewFailureReason };

export function buildAuthRequestView(input: BuildAuthRequestViewInput): BuildAuthRequestViewResult {
	const { impact } = input;
	if (impact.decision !== 'REQUIRE_AUTH') {
		return { ok: false, reason: 'AUTH_NOT_REQUIRED' };
	}

	const targets = [];
	for (const item of impact.items) {
		const name = input.targetNames.get(item.target.resourceId);
		if (name === undefined) return { ok: false, reason: 'TARGET_NAME_MISSING' };
		targets.push({
			resourceId: item.target.resourceId,
			name,
			resourceType: item.target.resourceType,
			protected: item.status === 'PROTECTED',
			possiblyProtected: item.status === 'POSSIBLY_PROTECTED',
		});
	}

	const rulesById = new Map(input.rules.map((rule) => [rule.id, rule]));
	const appliedRules = new Map<string, AuthRequestRule>();
	const addRule = (ruleId: string, basis: AuthRequestRule['basis']): boolean => {
		if (appliedRules.has(ruleId)) return true;
		const rule = rulesById.get(ruleId);
		if (!rule) return false;
		appliedRules.set(ruleId, {
			ruleId,
			resourceId: rule.resourceId,
			displayName: rule.displayName,
			resourceType: rule.resourceType,
			protectionMode: rule.protectionMode,
			basis,
		});
		return true;
	};
	for (const item of impact.items) {
		for (const applied of item.protection.appliedRules) {
			if (!addRule(applied.ruleId, applied.basis)) return { ok: false, reason: 'RULE_NOT_FOUND' };
		}
		for (const affected of item.indirectlyAffected) {
			if (!addRule(affected.ruleId, 'DESCENDANT')) return { ok: false, reason: 'RULE_NOT_FOUND' };
		}
	}

	const parsed = AuthRequestViewSchema.safeParse({
		requestId: input.requestId,
		operation: input.operation,
		account: input.account,
		drive: input.drive,
		totalCount: impact.totalCount,
		protectedCount: impact.protectedCount,
		possiblyProtectedCount: impact.possiblyProtectedCount,
		targets,
		rules: [...appliedRules.values()],
		affectedProtectedResources: impact.affectedProtectedResources.map((affected) => ({
			resourceId: affected.resourceId,
			displayName: affected.displayName,
			resourceType: affected.resourceType,
		})),
		authMethod: 'password',
	});
	return parsed.success ? { ok: true, view: parsed.data } : { ok: false, reason: 'INVALID_VIEW' };
}
