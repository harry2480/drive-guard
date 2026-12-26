/**
 * 祖先チェーンの記録・照合による階層解決（要件 10.2〜10.5、FR-003、FR-006）。
 *
 * Google Drive API を使わず、画面から得た情報（表示中フォルダ・パンくず、要件 10.2）と
 * 保護対象の登録時に記録した祖先チェーン（ProtectedResource.ancestorIds）から、
 * 操作対象と保護対象の祖先・子孫関係を解決する。
 *
 * - 画面情報は Drive Adapter（#65・#69）が DOM から抽出し、ScreenContext として渡す。ここでは DOM を扱わない
 * - 保護状態の判定（直接保護・継承保護）は evaluateProtection、間接削除の判定は evaluateDeletionImpact に委ねる。
 *   ここでは画面情報から各操作対象の祖先チェーンを組み立てて渡すだけで、判定を重複実装しない
 * - 所属フォルダを画面から読み取れない画面（検索結果、最近使用したアイテム、スター付き等）では
 *   祖先チェーンを null とし、所属フォルダ不明（folderUnobservable）として判定に渡す。
 *   継承しうる保護があれば追加認証を求め、なければ通常どおり判定する（要件 10.4）
 * - フォルダ画面なのに表示中フォルダを特定できない・観測が不整合・画面種別を認識できない場合は
 *   判定不能（HIERARCHY_UNRESOLVED）として拒否する（Fail Closed）
 * - 画面で観測した祖先と記録済み祖先の相違を検出し、記録の更新または利用者への再確認が必要かを返す（要件 10.3）
 * - 副作用のない純粋関数。chrome API・ストレージ・DOM・時刻・乱数に依存しない。
 *   祖先チェーンの記録日時・タイムアウト・ログ記録は呼び出し側（hierarchy-resolution-service）で扱う
 */
import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import {
	ScreenContextSchema,
	type ScreenContext,
	type ViewType,
} from '@/src/messaging/message-contract';
import {
	evaluateDeletionImpact,
	type DeletionImpactEvaluation,
} from '@/src/protection/evaluate-deletion-impact';
import {
	ProtectionTargetSchema,
	type AncestorChain,
	type ProtectionTarget,
} from '@/src/protection/evaluate-protection';
import { IdentifierSchema } from '@/src/schemas/common';
import { ProtectedResourceSchema, type ProtectedResource } from '@/src/schemas/protected-resource';

/** 表示中フォルダから所属フォルダを判定できる画面種別（要件 10.4） */
export const FOLDER_VIEW_TYPES = [
	'FOLDER',
	'MY_DRIVE',
	'SHARED_DRIVE',
] as const satisfies readonly ViewType[];

/**
 * 所属フォルダを画面から読み取れない画面種別（要件 10.4）。
 * 実機検証で、これらの画面の DOM には所属フォルダの情報がないことを確認している。
 * ここからの削除は、継承しうる保護があれば追加認証を求める（判定不能として拒否しない）。
 * 画面種別を認識できない場合（OTHER）は含めず、判定不能として拒否する
 */
export const FOLDERLESS_VIEW_TYPES = [
	'SHARED_WITH_ME',
	'RECENT',
	'STARRED',
	'SEARCH',
	'TRASH',
] as const satisfies readonly ViewType[];

/** 祖先フォルダ ID 列（直近の親から順）と、ルートまで取得できたか */
export type ObservedAncestors = {
	ancestorIds: string[];
	complete: boolean;
};

/** 画面上でのリソースの位置 */
export type ScreenPlacement = 'CURRENT_FOLDER' | 'BREADCRUMB' | 'LISTED';

/** 画面情報から祖先チェーンを得られなかった理由 */
export type UnobservableReason =
	/** 所属フォルダを画面から読み取れない画面種別（検索結果等、FOLDERLESS_VIEW_TYPES） */
	| 'VIEW_WITHOUT_FOLDER'
	/** 画面種別を認識できない（OTHER） */
	| 'VIEW_UNRECOGNIZED'
	/** フォルダ画面だが表示中フォルダを特定できなかった */
	| 'CURRENT_FOLDER_UNKNOWN'
	/** 観測した祖先が重複・自己参照を含み、階層情報として信頼できない */
	| 'OBSERVATION_INCONSISTENT';

export type ScreenObservation =
	| { status: 'OBSERVED'; placement: ScreenPlacement; ancestors: ObservedAncestors }
	| { status: 'UNOBSERVABLE'; reason: UnobservableReason };

/**
 * 画面上のリソースの祖先チェーンを観測する。
 *
 * - 表示中フォルダそのもの: パンくず
 * - パンくず上の祖先フォルダ: そのフォルダより上のパンくず
 * - それ以外: 表示中フォルダの一覧にあるリソースとみなし、[表示中フォルダ, ...パンくず]
 *
 * ScreenContext.breadcrumbIds は表示中フォルダを含まない、直近の親から順の祖先 ID 列とする（メッセージ契約）。
 */
export function observeAncestorsOnScreen(
	screen: ScreenContext,
	resourceId: string,
): ScreenObservation {
	const folder = readCurrentFolder(screen);
	if (folder.status === 'UNOBSERVABLE') return folder;
	const { currentFolderId } = folder;
	const { breadcrumbIds, breadcrumbComplete } = screen;

	if (resourceId === currentFolderId) {
		return {
			status: 'OBSERVED',
			placement: 'CURRENT_FOLDER',
			ancestors: { ancestorIds: [...breadcrumbIds], complete: breadcrumbComplete },
		};
	}
	const index = breadcrumbIds.indexOf(resourceId);
	if (index !== -1) {
		return {
			status: 'OBSERVED',
			placement: 'BREADCRUMB',
			ancestors: { ancestorIds: breadcrumbIds.slice(index + 1), complete: breadcrumbComplete },
		};
	}
	return {
		status: 'OBSERVED',
		placement: 'LISTED',
		ancestors: { ancestorIds: [currentFolderId, ...breadcrumbIds], complete: breadcrumbComplete },
	};
}

/** 操作対象1件の祖先チェーンの解決結果 */
export type TargetAncestorResolution =
	| {
			status: 'RESOLVED';
			target: ProtectionTarget;
			placement: ScreenPlacement;
			ancestors: AncestorChain;
	  }
	| {
			status: 'UNRESOLVED';
			target: ProtectionTarget;
			reason: UnobservableReason;
			errorCode: Extract<ErrorCode, 'HIERARCHY_UNRESOLVED'>;
			ancestors: null;
	  };

/**
 * 操作対象の祖先チェーンを画面情報から解決する。
 * 画面から判定できない場合は ancestors を null とし、HIERARCHY_UNRESOLVED を返す（要件 10.4）。
 * 判定の扱い（所属フォルダ不明か判定不能か）は reason で区別する。
 */
export function resolveTargetAncestors(
	screen: ScreenContext,
	target: ProtectionTarget,
): TargetAncestorResolution {
	const observation = observeAncestorsOnScreen(screen, target.resourceId);
	if (observation.status === 'UNOBSERVABLE') {
		return {
			status: 'UNRESOLVED',
			target,
			reason: observation.reason,
			errorCode: 'HIERARCHY_UNRESOLVED',
			ancestors: null,
		};
	}
	return {
		status: 'RESOLVED',
		target,
		placement: observation.placement,
		ancestors: {
			ancestorIds: observation.ancestors.ancestorIds,
			complete: observation.ancestors.complete,
			source: 'screen',
			recordedAt: null,
		},
	};
}

/** 画面上での削除操作の判定入力 */
export const ScreenDeletionInputSchema = z.object({
	screen: ScreenContextSchema,
	targets: z.array(ProtectionTargetSchema).min(1),
	rules: z.array(ProtectedResourceSchema),
});
export type ScreenDeletionInput = z.infer<typeof ScreenDeletionInputSchema>;

export type ScreenDeletionEvaluation = {
	/** 操作全体の判定（evaluateDeletionImpact の結果） */
	impact: DeletionImpactEvaluation;
	/** 操作対象ごとの祖先チェーンの解決結果（選択順）。入力が不正な場合は空 */
	resolutions: TargetAncestorResolution[];
};

/**
 * 画面情報から各操作対象の祖先チェーンを解決し、削除操作の影響を判定する。
 *
 * - 継承保護: 表示中フォルダ・パンくずに再帰保護の保護対象が含まれれば INHERITED（evaluateProtection）
 * - 間接削除: 操作対象が保護対象の記録済み祖先チェーンに含まれれば保護対象として扱う（evaluateDeletionImpact）
 * - 所属フォルダを読み取れない画面（VIEW_WITHOUT_FOLDER）では、操作対象を所属フォルダ不明として判定する。
 *   継承しうる保護（再帰保護）がアカウントにあれば追加認証を求め、なければ通常どおり判定する
 * - それ以外の理由で祖先チェーンを得られない場合は、直接保護に一致しない操作対象を判定不能
 *   （HIERARCHY_UNRESOLVED）とし、操作全体を拒否する
 *
 * 入力が不正な場合は例外を投げずに拒否（DENY）する。
 */
export function evaluateDeletionOnScreen(input: unknown): ScreenDeletionEvaluation {
	const parsed = ScreenDeletionInputSchema.safeParse(input);
	if (!parsed.success) {
		// 判定入力の検証と不正時の結果は evaluateDeletionImpact に揃える
		return { impact: evaluateDeletionImpact(input), resolutions: [] };
	}
	const { screen, targets, rules } = parsed.data;
	const resolutions = targets.map((target) => resolveTargetAncestors(screen, target));
	const impact = evaluateDeletionImpact({
		targets: resolutions.map((resolution) => ({
			target: resolution.target,
			ancestors: resolution.ancestors,
			folderUnobservable:
				resolution.status === 'UNRESOLVED' && resolution.reason === 'VIEW_WITHOUT_FOLDER',
		})),
		rules,
	});
	return { impact, resolutions };
}

/** 保護対象の登録時に記録する祖先チェーン（要件 10.3） */
export type AncestorRecord = {
	ancestorIds: string[];
	ancestorsComplete: boolean;
	/** 画面から祖先チェーンを得られなかった場合の理由。得られた場合は null */
	unobservableReason: UnobservableReason | null;
};

/**
 * 保護対象として登録するリソースの祖先チェーンを画面情報から組み立てる（要件 10.3）。
 * 画面から取得できない場合は空の祖先チェーンを不完全として返し、利用者に表示できるよう理由を添える。
 */
export function buildAncestorRecord(screen: ScreenContext, resourceId: string): AncestorRecord {
	const observation = observeAncestorsOnScreen(screen, resourceId);
	if (observation.status === 'UNOBSERVABLE') {
		return { ancestorIds: [], ancestorsComplete: false, unobservableReason: observation.reason };
	}
	const { ancestorIds, complete } = observation.ancestors;
	if (!isConsistentChain(resourceId, ancestorIds)) {
		return {
			ancestorIds: [],
			ancestorsComplete: false,
			unobservableReason: 'OBSERVATION_INCONSISTENT',
		};
	}
	return { ancestorIds, ancestorsComplete: complete, unobservableReason: null };
}

/** 記録済み祖先と観測した祖先の比較結果 */
export type AncestorComparison =
	/** 観測した範囲で一致し、記録に追加できる情報もない */
	| 'MATCH'
	/** 矛盾はないが、観測した祖先の方が詳しい（記録が不完全） */
	| 'RECORD_EXTENDABLE'
	/** 祖先が食い違う（拡張機能の観測外で移動された可能性がある、要件 10.5） */
	| 'MISMATCH';

/**
 * 記録済み祖先と観測した祖先を比較する。どちらも直近の親から順に並ぶ。
 * 不完全な祖先チェーンは、直近の親から取得できた範囲だけを持つものとして扱う。
 */
export function compareAncestorChains(
	recorded: ObservedAncestors,
	observed: ObservedAncestors,
): AncestorComparison {
	const commonLength = Math.min(recorded.ancestorIds.length, observed.ancestorIds.length);
	for (let index = 0; index < commonLength; index += 1) {
		if (recorded.ancestorIds[index] !== observed.ancestorIds[index]) return 'MISMATCH';
	}
	const recordedLength = recorded.ancestorIds.length;
	const observedLength = observed.ancestorIds.length;
	// ルートまで取得できた側より、もう一方が長いことはありえない
	if (recorded.complete && observedLength > recordedLength) return 'MISMATCH';
	if (observed.complete && recordedLength > observedLength) return 'MISMATCH';
	if (recorded.complete && observed.complete) return 'MATCH';
	if (!recorded.complete && (observed.complete || observedLength > recordedLength)) {
		return 'RECORD_EXTENDABLE';
	}
	return 'MATCH';
}

/** 相違に対して必要な対応 */
export type DiscrepancyAction =
	/** 観測した祖先で記録を更新する（矛盾のない補完） */
	| 'UPDATE_RECORD'
	/** 利用者に再確認を促す（記録との矛盾、または記録の破損） */
	| 'RECONFIRM';

export type AncestorDiscrepancyKind = Exclude<AncestorComparison, 'MATCH'> | 'RECORD_INCONSISTENT';

/** 記録済み祖先チェーンの相違（要件 10.3） */
export type AncestorDiscrepancy = {
	ruleId: string;
	resourceId: string;
	kind: AncestorDiscrepancyKind;
	action: DiscrepancyAction;
	/**
	 * 画面で観測したリソース。保護対象そのものか、記録済み祖先チェーン上のフォルダ
	 * （保護対象が画面に表示されず、その祖先フォルダを表示している場合）
	 */
	observedResourceId: string;
	recorded: ObservedAncestors;
	/** 観測結果を反映した保護対象の祖先チェーン（記録の更新・再確認画面に使う） */
	proposed: ObservedAncestors;
};

/** 相違検出の入力 */
export const AncestorDiscrepancyInputSchema = z.object({
	accountId: IdentifierSchema,
	screen: ScreenContextSchema,
	/**
	 * 表示中フォルダの一覧に表示されているリソースの ID。
	 * 一覧にあるリソースは表示中フォルダの直下にあるとみなす
	 */
	listedResourceIds: z.array(IdentifierSchema),
	rules: z.array(ProtectedResourceSchema),
});
export type AncestorDiscrepancyInput = z.infer<typeof AncestorDiscrepancyInputSchema>;

export type AncestorDiscrepancyResult =
	| { status: 'CHECKED'; checkedRuleIds: string[]; discrepancies: AncestorDiscrepancy[] }
	| { status: 'INVALID_INPUT' }
	| { status: 'UNOBSERVABLE'; reason: UnobservableReason };

/**
 * 画面で保護対象またはその祖先フォルダを表示した際に、記録済みの祖先チェーンとの相違を検出する（要件 10.3）。
 *
 * - 保護対象そのものが表示中フォルダ・パンくず・一覧にあれば、その祖先と記録を比較する
 * - 保護対象が表示されず、記録済み祖先チェーン上のフォルダが表示中フォルダ・パンくずにあれば、
 *   そのフォルダより上の祖先と記録を比較する（直近の祖先を優先）
 * - 一覧に保護対象がないことは移動の根拠にしない（一覧は部分的にしか表示されない場合がある）
 */
export function detectAncestorDiscrepancies(input: unknown): AncestorDiscrepancyResult {
	const parsed = AncestorDiscrepancyInputSchema.safeParse(input);
	if (!parsed.success) return { status: 'INVALID_INPUT' };
	const { accountId, screen, rules } = parsed.data;

	const folder = readCurrentFolder(screen);
	if (folder.status === 'UNOBSERVABLE') return folder;

	const visibleFolderIds = new Set([folder.currentFolderId, ...screen.breadcrumbIds]);
	const listed = new Set(parsed.data.listedResourceIds);
	const checkedRuleIds: string[] = [];
	const discrepancies: AncestorDiscrepancy[] = [];

	for (const rule of rules) {
		if (rule.accountId !== accountId) continue;
		const anchor = findObservedAnchor(rule, visibleFolderIds, listed);
		if (anchor === null) continue;
		checkedRuleIds.push(rule.id);

		const observation = observeAncestorsOnScreen(screen, anchor.resourceId);
		if (observation.status === 'UNOBSERVABLE') continue;
		const discrepancy = compareRuleWithObservation(rule, anchor, observation.ancestors);
		if (discrepancy !== null) discrepancies.push(discrepancy);
	}
	return { status: 'CHECKED', checkedRuleIds, discrepancies };
}

type ObservedAnchor = {
	resourceId: string;
	/** 保護対象の記録済み祖先チェーン上の位置。保護対象そのものは -1 */
	recordedIndex: number;
};

function findObservedAnchor(
	rule: ProtectedResource,
	visibleFolderIds: ReadonlySet<string>,
	listed: ReadonlySet<string>,
): ObservedAnchor | null {
	if (visibleFolderIds.has(rule.resourceId) || listed.has(rule.resourceId)) {
		return { resourceId: rule.resourceId, recordedIndex: -1 };
	}
	const recordedIndex = rule.ancestorIds.findIndex((id) => visibleFolderIds.has(id));
	if (recordedIndex === -1) return null;
	const resourceId = rule.ancestorIds[recordedIndex];
	return resourceId === undefined ? null : { resourceId, recordedIndex };
}

function compareRuleWithObservation(
	rule: ProtectedResource,
	anchor: ObservedAnchor,
	observedAnchorAncestors: ObservedAncestors,
): AncestorDiscrepancy | null {
	const recorded: ObservedAncestors = {
		ancestorIds: [...rule.ancestorIds],
		complete: rule.ancestorsComplete,
	};
	// 保護対象から観測したフォルダまでの記録（画面に表示されない部分）はそのまま使う。
	// 起点は画面に表示された最も近い祖先なので、この部分と観測した祖先は重複しない
	const proposed: ObservedAncestors = {
		ancestorIds: [
			...rule.ancestorIds.slice(0, anchor.recordedIndex + 1),
			...observedAnchorAncestors.ancestorIds,
		],
		complete: observedAnchorAncestors.complete,
	};
	const base = { ruleId: rule.id, resourceId: rule.resourceId, recorded };

	if (!isConsistentChain(rule.resourceId, rule.ancestorIds)) {
		return {
			...base,
			kind: 'RECORD_INCONSISTENT',
			action: 'RECONFIRM',
			observedResourceId: anchor.resourceId,
			proposed,
		};
	}

	const comparison = compareAncestorChains(
		{
			ancestorIds: rule.ancestorIds.slice(anchor.recordedIndex + 1),
			complete: rule.ancestorsComplete,
		},
		observedAnchorAncestors,
	);
	if (comparison === 'MATCH') return null;
	return {
		...base,
		kind: comparison,
		action: comparison === 'RECORD_EXTENDABLE' ? 'UPDATE_RECORD' : 'RECONFIRM',
		observedResourceId: anchor.resourceId,
		proposed,
	};
}

/** 所属フォルダを判定できる画面か確認し、表示中フォルダの ID を返す */
function readCurrentFolder(
	screen: ScreenContext,
):
	| { status: 'FOLDER'; currentFolderId: string }
	| { status: 'UNOBSERVABLE'; reason: UnobservableReason } {
	if ((FOLDERLESS_VIEW_TYPES as readonly ViewType[]).includes(screen.viewType)) {
		return { status: 'UNOBSERVABLE', reason: 'VIEW_WITHOUT_FOLDER' };
	}
	if (!(FOLDER_VIEW_TYPES as readonly ViewType[]).includes(screen.viewType)) {
		return { status: 'UNOBSERVABLE', reason: 'VIEW_UNRECOGNIZED' };
	}
	if (screen.currentFolderId === null) {
		return { status: 'UNOBSERVABLE', reason: 'CURRENT_FOLDER_UNKNOWN' };
	}
	// 表示中フォルダとパンくずが重複・循環していれば、どの位置関係も信頼しない
	if (!isConsistentChain(screen.currentFolderId, screen.breadcrumbIds)) {
		return { status: 'UNOBSERVABLE', reason: 'OBSERVATION_INCONSISTENT' };
	}
	return { status: 'FOLDER', currentFolderId: screen.currentFolderId };
}

/** 祖先チェーンに重複・自己参照がない（循環していない）か */
function isConsistentChain(resourceId: string, ancestorIds: readonly string[]): boolean {
	return !ancestorIds.includes(resourceId) && new Set(ancestorIds).size === ancestorIds.length;
}
