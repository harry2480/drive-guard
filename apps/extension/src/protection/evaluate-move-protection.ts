/**
 * 移動前後の保護状態の比較（要件 FR-010、5.5、7.2、AC-012・AC-013）。
 *
 * 移動対象リソースについて、移動前と移動後の祖先チェーンそれぞれで保護状態を判定し、
 * 保護が弱まる移動だけに追加認証を要求する。保護が維持される移動は許可し、判定不能な場合は拒否する。
 *
 * - 副作用のない純粋関数。保護状態の判定は evaluateProtection（#33）に委ねる
 * - 移動前後の祖先チェーン・所属ドライブは画面（パンくず、移動先ダイアログ等）から取得したものを
 *   呼び出し側が引数で渡す（要件 10章。Google Drive API・OAuth は使わない）
 * - 個別登録された保護はリソース ID で照合するため、移動後も維持される（要件 5.5）
 * - 保護判定ログの記録と、移動に伴う記録済み祖先チェーンの更新（要件 10.3）は呼び出し側で行う
 */
import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import { IdentifierSchema } from '@/src/schemas/common';
import { ProtectedResourceSchema, type ProtectedResource } from '@/src/schemas/protected-resource';
import {
	AncestorChainSchema,
	evaluateProtection,
	ProtectionTargetSchema,
	type AncestorChain,
	type ProtectionEvaluation,
	type ProtectionTarget,
} from '@/src/protection/evaluate-protection';

/**
 * 所属ドライブ（要件 10.2）。共有ドライブの場合は共有ドライブの ID を持つ。
 * 画面から判定できない場合は null を渡す。
 */
export const DriveLocationSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('my_drive') }),
	z.object({ kind: z.literal('shared_drive'), driveId: IdentifierSchema }),
]);
export type DriveLocation = z.infer<typeof DriveLocationSchema>;

/**
 * 移動前または移動後の位置。
 * ancestors は移動対象から見た祖先チェーン（直近の親から順）。移動後なら移動先フォルダを先頭にする。
 * 祖先情報を取得できない場合は null を渡す。
 */
export const MoveLocationSchema = z.object({
	ancestors: AncestorChainSchema.nullable(),
	drive: DriveLocationSchema.nullable(),
});
export type MoveLocation = z.infer<typeof MoveLocationSchema>;

/** 移動の判定入力。共有ドライブ自体は移動できないため、resourceType に drive は指定できない */
export const MoveProtectionInputSchema = z.object({
	target: ProtectionTargetSchema.refine((value) => value.resourceType !== 'drive', {
		message: '共有ドライブ自体は移動対象にできない',
	}),
	source: MoveLocationSchema,
	destination: MoveLocationSchema,
	rules: z.array(ProtectedResourceSchema),
});
export type MoveProtectionInput = z.infer<typeof MoveProtectionInputSchema>;

/** 移動の種別（要件 FR-010） */
export type MoveKind =
	| 'WITHIN_MY_DRIVE'
	| 'WITHIN_SHARED_DRIVE'
	| 'BETWEEN_SHARED_DRIVES'
	| 'MY_DRIVE_TO_SHARED_DRIVE'
	| 'SHARED_DRIVE_TO_MY_DRIVE'
	| 'UNDETERMINED';

/**
 * 保護の強さ。NONE < SELF < FULL の順に強い。
 * - FULL: 移動対象と、その全子孫が保護される（ファイル・ショートカットは保護されていれば FULL）
 * - SELF: フォルダ自体だけが保護され、子孫は保護されない（フォルダ単体の個別保護のみ）
 * - NONE: 保護されない
 */
export type ProtectionLevel = 'NONE' | 'SELF' | 'FULL';

/** 判定結果（要件 7.2：維持される移動は許可、弱まる移動は認証要求、判定不能は拒否） */
export type MoveProtectionDecision = 'ALLOW' | 'REQUIRE_AUTH' | 'DENY';

export type MoveProtectionReasonCode =
	| 'NOT_PROTECTED'
	| 'PROTECTION_MAINTAINED'
	| 'PROTECTION_WEAKENED'
	| 'SOURCE_UNDETERMINED'
	| 'DESTINATION_UNDETERMINED'
	| 'COMPARISON_UNDETERMINED'
	| 'DRIVE_INCONSISTENT'
	| 'INVALID_INPUT';

export type MoveProtectionEvaluation = {
	decision: MoveProtectionDecision;
	reasonCode: MoveProtectionReasonCode;
	/** 拒否する場合の標準エラーコード */
	errorCode: ErrorCode | null;
	/** 移動対象リソース。入力が不正で特定できない場合は null */
	target: ProtectionTarget | null;
	moveKind: MoveKind;
	/** 移動前・移動後の保護判定。判定前に拒否した場合は null */
	before: ProtectionEvaluation | null;
	after: ProtectionEvaluation | null;
	/** 移動前・移動後の保護の強さ。判定できない場合は null */
	beforeLevel: ProtectionLevel | null;
	afterLevel: ProtectionLevel | null;
	/**
	 * 記録済み祖先チェーンに移動対象を含む保護ルールの ID（保護階層を含むフォルダの移動）。
	 * これらは個別登録のため移動後も保護が維持されるが、記録済みの祖先チェーンが古くなるため、
	 * 呼び出し側で祖先チェーンの更新または再確認を行う（要件 10.3、10.5）
	 */
	containedRuleIds: string[];
};

const LEVEL_ORDER: Record<ProtectionLevel, number> = { NONE: 0, SELF: 1, FULL: 2 };

/**
 * 移動前後の保護状態を比較し、移動を許可・認証要求・拒否のいずれにするかを判定する。
 * 入力は Zod で検証し、不正な場合は例外を投げずに拒否する（Fail Closed）。
 */
export function evaluateMoveProtection(input: unknown): MoveProtectionEvaluation {
	const parsed = MoveProtectionInputSchema.safeParse(input);
	if (!parsed.success) {
		return deny({
			reasonCode: 'INVALID_INPUT',
			errorCode: 'PROTECTION_UNKNOWN',
			target: null,
			moveKind: 'UNDETERMINED',
			containedRuleIds: [],
		});
	}

	const { target, source, destination } = parsed.data;
	const rules = parsed.data.rules.filter((rule) => rule.accountId === target.accountId);
	const moveKind = classifyMove(source.drive, destination.drive);
	const containedRuleIds = findContainedRuleIds(target, rules);
	const common = { target, moveKind, containedRuleIds };

	const sourceAncestors = withDriveRoot(source);
	const destinationAncestors = withDriveRoot(destination);
	if (sourceAncestors === 'INCONSISTENT' || destinationAncestors === 'INCONSISTENT') {
		// 祖先チェーンと所属ドライブが食い違う場合は、どちらの情報も信頼しない
		return deny({ ...common, reasonCode: 'DRIVE_INCONSISTENT', errorCode: 'HIERARCHY_UNRESOLVED' });
	}

	const before = evaluateProtection({ target, ancestors: sourceAncestors, rules });
	const after = evaluateProtection({ target, ancestors: destinationAncestors, rules });
	const evaluations = { before, after };

	if (before.status === 'UNKNOWN') {
		return deny({
			...common,
			...evaluations,
			reasonCode: 'SOURCE_UNDETERMINED',
			errorCode: before.errorCode ?? 'PROTECTION_UNKNOWN',
		});
	}
	if (after.status === 'UNKNOWN') {
		return deny({
			...common,
			...evaluations,
			reasonCode: 'DESTINATION_UNDETERMINED',
			errorCode: after.errorCode ?? 'PROTECTION_UNKNOWN',
		});
	}

	const beforeRange = toLevelRange(target, before);
	const afterRange = toLevelRange(target, after);
	const levels = {
		beforeLevel: beforeRange.exact ? beforeRange.min : null,
		afterLevel: afterRange.exact ? afterRange.min : null,
	};

	if (beforeRange.exact && beforeRange.min === 'NONE') {
		return {
			...common,
			...evaluations,
			...levels,
			decision: 'ALLOW',
			reasonCode: 'NOT_PROTECTED',
			errorCode: null,
		};
	}
	// 移動前の保護がとりうる最大値を、移動後の保護の最小値が下回らなければ保護は維持される
	if (LEVEL_ORDER[afterRange.min] >= LEVEL_ORDER[beforeRange.max]) {
		return {
			...common,
			...evaluations,
			...levels,
			decision: 'ALLOW',
			reasonCode: 'PROTECTION_MAINTAINED',
			errorCode: null,
		};
	}
	// 移動後の保護がとりうる最大値が、移動前の保護の最小値を下回れば保護は確実に弱まる
	if (LEVEL_ORDER[afterRange.max] < LEVEL_ORDER[beforeRange.min]) {
		return {
			...common,
			...evaluations,
			...levels,
			decision: 'REQUIRE_AUTH',
			reasonCode: 'PROTECTION_WEAKENED',
			errorCode: null,
		};
	}
	// 継承保護の有無が確定せず、維持とも弱化とも言えない場合は拒否する
	return deny({
		...common,
		...evaluations,
		...levels,
		reasonCode: 'COMPARISON_UNDETERMINED',
		errorCode: 'HIERARCHY_UNRESOLVED',
	});
}

function deny(params: {
	reasonCode: MoveProtectionReasonCode;
	errorCode: ErrorCode;
	target: ProtectionTarget | null;
	moveKind: MoveKind;
	containedRuleIds: string[];
	before?: ProtectionEvaluation;
	after?: ProtectionEvaluation;
	beforeLevel?: ProtectionLevel | null;
	afterLevel?: ProtectionLevel | null;
}): MoveProtectionEvaluation {
	return {
		before: null,
		after: null,
		beforeLevel: null,
		afterLevel: null,
		...params,
		decision: 'DENY',
	};
}

function classifyMove(source: DriveLocation | null, destination: DriveLocation | null): MoveKind {
	if (source === null || destination === null) return 'UNDETERMINED';
	if (source.kind === 'my_drive') {
		return destination.kind === 'my_drive' ? 'WITHIN_MY_DRIVE' : 'MY_DRIVE_TO_SHARED_DRIVE';
	}
	if (destination.kind === 'my_drive') return 'SHARED_DRIVE_TO_MY_DRIVE';
	return source.driveId === destination.driveId ? 'WITHIN_SHARED_DRIVE' : 'BETWEEN_SHARED_DRIVES';
}

/**
 * 共有ドライブ配下の場合、共有ドライブ自体を最上位の祖先として祖先チェーンに含める。
 * 共有ドライブの再帰保護を、パンくずが省略されていても継承判定に反映するため。
 * 共有ドライブの ID が最上位以外に現れる、または完全なチェーンの最上位が別 ID の場合は食い違いとする。
 */
function withDriveRoot(location: MoveLocation): AncestorChain | null | 'INCONSISTENT' {
	const { ancestors, drive } = location;
	if (ancestors === null || drive === null || drive.kind === 'my_drive') return ancestors;

	const ids = ancestors.ancestorIds;
	const index = ids.indexOf(drive.driveId);
	if (index === -1) {
		if (ancestors.complete && ids.length > 0) return 'INCONSISTENT';
		return { ...ancestors, ancestorIds: [...ids, drive.driveId] };
	}
	return index === ids.length - 1 ? ancestors : 'INCONSISTENT';
}

/** 記録済み祖先チェーンに移動対象を含む保護ルール（移動対象の子孫として登録された保護対象） */
function findContainedRuleIds(target: ProtectionTarget, rules: ProtectedResource[]): string[] {
	if (target.resourceType !== 'folder') return [];
	return rules
		.filter((rule) => rule.ancestorIds.includes(target.resourceId))
		.map((rule) => rule.id);
}

/**
 * 判定結果から保護の強さの範囲を求める。
 * 個別保護だけが見つかり継承保護が判定できない場合（祖先チェーンが不完全）は、
 * 継承保護がある可能性を残して最大値を FULL とする。
 */
function toLevelRange(
	target: ProtectionTarget,
	evaluation: ProtectionEvaluation,
): { min: ProtectionLevel; max: ProtectionLevel; exact: boolean } {
	const min = toKnownLevel(target, evaluation);
	const exact = evaluation.inheritanceResult !== 'UNDETERMINED' || min === 'FULL';
	return { min, max: exact ? min : 'FULL', exact };
}

function toKnownLevel(target: ProtectionTarget, evaluation: ProtectionEvaluation): ProtectionLevel {
	if (evaluation.appliedRules.length === 0) return 'NONE';
	// ファイル・ショートカットには子孫がないため、保護されていれば FULL とする
	if (target.resourceType !== 'folder') return 'FULL';
	// 継承保護は再帰保護からのみ生じるため、recursive のルールが1件でもあれば子孫まで保護される
	return evaluation.appliedRules.some((rule) => rule.protectionMode === 'recursive')
		? 'FULL'
		: 'SELF';
}
