/**
 * 階層解決サービス（要件 10.3〜10.6、FR-003、FR-006、FR-028）。
 *
 * 純粋関数の階層解決（src/protection/resolve-hierarchy.ts）に、保護対象の読み込み・
 * 判定タイムアウト（10秒）・共通 Logger への記録を加える。
 *
 * - 画面情報（ScreenContext）は Drive Adapter が DOM から抽出し、メッセージ契約で検証した値を受け取る
 * - 保護判定全体が10秒を超えた場合は判定不能（UNKNOWN）として拒否する（要件 10.6、FR-003）
 * - 所属フォルダを読み取れない画面からの削除で認証を要求した場合も、理由（reasonCode・itemReasonCodes・
 *   hierarchyUnresolvedReasons）を保護判定ログに残す（要件 10.4、FR-028）
 * - 保護対象の読み込みに失敗した場合は失敗を記録してから reject する。呼び出し側は操作を許可しない（Fail Closed）
 * - 表示名・パスワード等の機密になりうる値はログに残さない
 */
import type { ErrorCode } from '@/src/errors/error-codes';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { ScreenContext } from '@/src/messaging/message-contract';
import type { ProtectionTarget } from '@/src/protection/evaluate-protection';
import {
	buildAncestorRecord,
	detectAncestorDiscrepancies,
	evaluateDeletionOnScreen,
	type AncestorDiscrepancyResult,
	type AncestorRecord,
	type ScreenDeletionEvaluation,
} from '@/src/protection/resolve-hierarchy';
import type { ProtectionStatus } from '@/src/schemas/enums';
import type {
	ProtectedResourceRepository,
	RegisterProtectedResourceInput,
	RegisterProtectedResourceResult,
} from '@/src/storage/protected-resource-repository';

/** 保護判定全体のタイムアウト（要件 10.6） */
export const PROTECTION_EVALUATION_TIMEOUT_MS = 10_000;

/** 階層解決サービスのログイベント名 */
export const HIERARCHY_RESOLUTION_EVENTS = {
	evaluateDeletion: 'protection.evaluate_deletion',
	checkAncestorRecords: 'protection.check_ancestor_records',
} as const;

export type HierarchyResolutionServiceDependencies = {
	readonly repository: Pick<ProtectedResourceRepository, 'listByAccount' | 'register'>;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** 保護判定全体のタイムアウト。省略時は10秒 */
	readonly timeoutMs?: number;
};

export type DeletionEvaluationRequest = {
	readonly accountId: string;
	readonly targets: readonly ProtectionTarget[];
	readonly screen: ScreenContext;
};

export type DeletionEvaluationOutcome =
	| ({ readonly status: 'EVALUATED'; readonly durationMs: number } & ScreenDeletionEvaluation)
	| {
			readonly status: 'TIMEOUT';
			readonly durationMs: number;
			/** タイムアウトは判定不能として扱い、操作を許可しない（要件 10.6） */
			readonly decision: 'DENY';
			readonly protectionStatus: Extract<ProtectionStatus, 'UNKNOWN'>;
			readonly errorCode: Extract<ErrorCode, 'PROTECTION_UNKNOWN'>;
	  };

export type AncestorRecordCheckRequest = {
	readonly accountId: string;
	readonly screen: ScreenContext;
	/** 表示中フォルダの一覧に表示されているリソースの ID */
	readonly listedResourceIds: readonly string[];
};

export type RegisterFromScreenResult = {
	readonly result: RegisterProtectedResourceResult;
	/** 記録した祖先チェーン。不完全な場合は利用者に表示する（要件 10.3） */
	readonly ancestorRecord: AncestorRecord;
};

export type HierarchyResolutionService = {
	/** 画面情報と記録済み祖先チェーンから削除操作を判定する。10秒を超えたら判定不能を返す */
	evaluateDeletion(
		request: DeletionEvaluationRequest,
		trace?: TraceContext | null,
	): Promise<DeletionEvaluationOutcome>;
	/** 画面で観測した祖先と記録済み祖先チェーンの相違を検出する（要件 10.3） */
	checkAncestorRecords(
		request: AncestorRecordCheckRequest,
		trace?: TraceContext | null,
	): Promise<AncestorDiscrepancyResult>;
	/** 画面から得た祖先チェーンを記録して保護対象を登録する（要件 10.3） */
	registerFromScreen(
		input: Omit<RegisterProtectedResourceInput, 'ancestors'>,
		screen: ScreenContext,
		trace?: TraceContext | null,
	): Promise<RegisterFromScreenResult>;
};

type TimedResult<T> = { readonly timedOut: false; readonly value: T } | { readonly timedOut: true };

export const createHierarchyResolutionService = (
	deps: HierarchyResolutionServiceDependencies,
): HierarchyResolutionService => {
	const { repository, logger, now } = deps;
	const timeoutMs = deps.timeoutMs ?? PROTECTION_EVALUATION_TIMEOUT_MS;

	/**
	 * task とタイムアウトを競わせる。タイムアウト後に task が失敗した場合も、握りつぶさずに記録する
	 */
	const withTimeout = <T>(
		task: Promise<T>,
		onLateFailure: (error: unknown) => Promise<unknown>,
	): Promise<TimedResult<T>> =>
		new Promise((resolve, reject) => {
			let timedOut = false;
			const timer = setTimeout(() => {
				timedOut = true;
				resolve({ timedOut: true });
			}, timeoutMs);
			task.then(
				(value) => {
					clearTimeout(timer);
					resolve({ timedOut: false, value });
				},
				(error: unknown) => {
					clearTimeout(timer);
					if (timedOut) {
						void onLateFailure(error);
						return;
					}
					reject(error);
				},
			);
		});

	const evaluateDeletion: HierarchyResolutionService['evaluateDeletion'] = async (
		request,
		trace,
	) => {
		const startedAt = now();
		const resourceIds = request.targets.map((target) => target.resourceId);
		const logBase = {
			category: 'PROTECTION',
			event: HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion,
			accountId: request.accountId,
			resourceIds,
			trace,
		} as const;

		const task = (async () => {
			const rules = await repository.listByAccount(request.accountId, trace);
			return evaluateDeletionOnScreen({
				screen: request.screen,
				targets: request.targets,
				rules,
			});
		})();

		let timed: TimedResult<ScreenDeletionEvaluation>;
		try {
			timed = await withTimeout(task, (error) =>
				logger.log({
					...logBase,
					level: 'ERROR',
					message: 'タイムアウト後に保護判定が失敗しました',
					result: 'FAILURE',
					error,
					errorCode: 'PROTECTION_UNKNOWN',
				}),
			);
		} catch (error) {
			await logger.log({
				...logBase,
				level: 'ERROR',
				message: '保護判定に失敗しました',
				result: 'FAILURE',
				error,
				errorCode: 'PROTECTION_UNKNOWN',
				durationMs: now() - startedAt,
			});
			throw error;
		}

		const durationMs = now() - startedAt;
		if (timed.timedOut) {
			await logger.log({
				...logBase,
				level: 'WARN',
				message: '保護判定がタイムアウトしたため判定不能として拒否しました',
				result: 'TIMEOUT',
				errorCode: 'PROTECTION_UNKNOWN',
				durationMs,
				context: { decision: 'DENY', protectionStatus: 'UNKNOWN', timeoutMs },
			});
			return {
				status: 'TIMEOUT',
				durationMs,
				decision: 'DENY',
				protectionStatus: 'UNKNOWN',
				errorCode: 'PROTECTION_UNKNOWN',
			};
		}

		const { impact, resolutions } = timed.value;
		// 保護判定ログ（FR-028）。非保護と判定した場合も記録する
		await logger.log({
			...logBase,
			// 判定不能等で拒否した場合は BLOCKED として理由のエラーコードを残す
			...(impact.decision === 'DENY'
				? {
						level: 'WARN',
						message: '保護判定の結果、操作を拒否しました',
						result: 'BLOCKED',
						errorCode: impact.errorCode ?? 'PROTECTION_UNKNOWN',
					}
				: { level: 'INFO', message: '保護判定が完了しました', result: 'SUCCESS' }),
			durationMs,
			context: {
				decision: impact.decision,
				reasonCode: impact.reasonCode,
				totalCount: impact.totalCount,
				protectedCount: impact.protectedCount,
				possiblyProtectedCount: impact.possiblyProtectedCount,
				unknownCount: impact.unknownCount,
				itemStatuses: impact.items.map((item) => item.status),
				itemReasonCodes: impact.items.map((item) => item.reasonCode),
				protectionStatuses: impact.items.map((item) => item.protection.status),
				appliedRuleIds: impact.items.flatMap((item) =>
					item.protection.appliedRules.map((rule) => rule.ruleId),
				),
				directResults: impact.items.map((item) => item.protection.directResult),
				inheritanceResults: impact.items.map((item) => item.protection.inheritanceResult),
				ancestorChecks: impact.items.map((item) => item.protection.ancestorCheck),
				indirectResults: impact.items.map((item) => item.indirectResult),
				indirectlyAffectedRuleIds: impact.affectedProtectedResources.map((rule) => rule.ruleId),
				ancestorSources: resolutions.map((resolution) =>
					resolution.status === 'RESOLVED' ? resolution.ancestors.source : null,
				),
				hierarchyUnresolvedReasons: resolutions.map((resolution) =>
					resolution.status === 'UNRESOLVED' ? resolution.reason : null,
				),
			},
		});
		return { status: 'EVALUATED', durationMs, impact, resolutions };
	};

	const checkAncestorRecords: HierarchyResolutionService['checkAncestorRecords'] = async (
		request,
		trace,
	) => {
		const rules = await repository.listByAccount(request.accountId, trace);
		const result = detectAncestorDiscrepancies({
			accountId: request.accountId,
			screen: request.screen,
			listedResourceIds: request.listedResourceIds,
			rules,
		});
		const base = {
			category: 'PROTECTION',
			event: HIERARCHY_RESOLUTION_EVENTS.checkAncestorRecords,
			accountId: request.accountId,
			trace,
		} as const;

		if (result.status === 'CHECKED') {
			const { discrepancies } = result;
			await logger.log({
				...base,
				level: discrepancies.length > 0 ? 'WARN' : 'INFO',
				message:
					discrepancies.length > 0
						? '記録済みの祖先チェーンとの相違を検出しました'
						: '記録済みの祖先チェーンを確認しました',
				result: 'SUCCESS',
				resourceIds: discrepancies.map((discrepancy) => discrepancy.resourceId),
				context: {
					checkedRuleIds: result.checkedRuleIds,
					discrepancyRuleIds: discrepancies.map((discrepancy) => discrepancy.ruleId),
					discrepancyKinds: discrepancies.map((discrepancy) => discrepancy.kind),
					discrepancyActions: discrepancies.map((discrepancy) => discrepancy.action),
				},
			});
		} else {
			await logger.log({
				...base,
				level: 'INFO',
				message: '画面から祖先を確認できないため照合しませんでした',
				result: 'SKIPPED',
				context: {
					status: result.status,
					reason: result.status === 'UNOBSERVABLE' ? result.reason : null,
				},
			});
		}
		return result;
	};

	const registerFromScreen: HierarchyResolutionService['registerFromScreen'] = async (
		input,
		screen,
		trace,
	) => {
		const ancestorRecord = buildAncestorRecord(screen, input.resourceId);
		const result = await repository.register(
			{
				...input,
				// 画面から祖先を取得できなかった場合は未記録（記録日時なし）として保存する
				...(ancestorRecord.unobservableReason === null
					? {
							ancestors: {
								ancestorIds: ancestorRecord.ancestorIds,
								complete: ancestorRecord.ancestorsComplete,
							},
						}
					: {}),
			},
			trace,
		);
		return { result, ancestorRecord };
	};

	return { evaluateDeletion, checkAncestorRecords, registerFromScreen };
};
