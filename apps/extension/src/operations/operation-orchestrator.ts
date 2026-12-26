/**
 * Service Worker の操作処理フロー（要件 7.3、7.4、FR-005、FR-014、FR-027、AC-019〜022・039・040・055）。
 *
 * Content Script が検知・遮断した操作を受け取り、次の順に処理する。
 * 1. 操作記録と開始ログを作る（DETECTED → BLOCKED_PENDING）
 * 2. 対象アカウント・対象リソースを特定する（RESOLVING）
 * 3. 保護判定を行う（EVALUATING）。階層解決と10秒のタイムアウトは #38、結論は操作制御マトリクス（#36）で決める
 * 4. 非保護なら実行を許可し（EXECUTING）、保護対象なら追加認証を要求し（AUTH_REQUIRED）、判定不能なら拒否する（DENIED）。
 *    所属フォルダを読み取れない画面からの削除で保護対象の可能性がある場合は、保護状態 UNKNOWN のまま
 *    追加認証を要求する（要件 10.4）
 * 5. 認証画面（UI-007）から認証結果を受け取り（AUTHENTICATING）、対象・アカウント・保護状態を再検証して
 *    認証許可を発行する（AUTHORIZED）
 * 6. 再実行時に、タブ・ドキュメントを含む実行時の文脈で認証許可を原子的に消費して1回だけ許可する（EXECUTING）
 * 7. 実行結果の報告を受け、Drive 上の観測で確認して（VERIFYING）、最終結果を記録する。
 *    十分な証拠がなければ成功にせず UNKNOWN とする（要件 7.5、AC-048、#49）
 *
 * - 操作状態は operation-state-machine.ts で許可された遷移だけで進める
 * - 判定不能・タイムアウト・例外の場合は削除を許可しない（Fail Closed）
 * - 一連のログは OPERATION_EVALUATE の Trace ID を引き継ぎ、同じ Trace ID で追跡できる（AC-055）
 * - 「操作を許可した」ログ（operation.permitted）と「実行結果」のログ（operation.completed）を分け、
 *   許可と実際の成功を区別する（FR-027）
 * - 認証許可の ID とパスワードは Service Worker の外（Content Script）に出さない
 * - 同じ操作への処理は操作ごとに直列化し、タイムアウトと応答が競合しても状態を壊さない
 */
import { z } from 'zod';
import type { AccountManager } from '@/src/accounts/account-manager';
import type { RateLimitedPasswordVerifier } from '@/src/auth/rate-limited-password-verifier';
import { GRANT_TTL_MS, type AuthorizationManager } from '@/src/authorization/authorization-manager';
import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import { evaluateDeletionUnderLogFailure } from '@/src/logging/log-failure-policy';
import type { LogInput, Logger } from '@/src/logging/logger';
import { recordRequiredLog } from '@/src/logging/required-log';
import type { LogPersistenceHealth } from '@/src/logging/resilient-log-sink';
import { createChildTraceContext, type TraceContext } from '@/src/logging/trace-context';
import type {
	OperationDecision,
	OperationTarget,
	RequestPayload,
	ResponsePayload,
	ScreenContext,
} from '@/src/messaging/message-contract';
import type { VerifiedSender } from '@/src/messaging/verify-sender';
import { buildAuthRequestView } from '@/src/operations/build-auth-request-view';
import type { HierarchyResolutionService } from '@/src/operations/hierarchy-resolution-service';
import {
	isTerminalOperationStatus,
	type OperationOutcomeResult,
	type OperationRecordManager,
	type TerminalOperationStatus,
} from '@/src/operations/operation-record-manager';
import type { OperationResultVerifier } from '@/src/operations/operation-result-verifier';
import { canTransitionOperation } from '@/src/operations/operation-state-machine';
import {
	type ReportedResultAssessment,
	assessReportedResult,
} from '@/src/operations/reported-result';
import { computeTargetSnapshotHash } from '@/src/operations/target-snapshot';
import type { DeletionImpactEvaluation } from '@/src/protection/evaluate-deletion-impact';
import {
	classifyDeletionImpact,
	decideByMatrix,
	type ProtectionClass,
} from '@/src/protection/evaluate-operation-control';
import type {
	AuthCancelReason,
	AuthRequestView,
	AuthSubmitResult,
	DriveKind,
} from '@/src/schemas/auth-request';
import type {
	OperationStatus,
	OperationType,
	ProtectionStatus,
	ResultType,
} from '@/src/schemas/enums';
import type { ProtectedResource } from '@/src/schemas/protected-resource';

/** 認証画面での認証を待つ時間（AUTH_REQUIRED・AUTHENTICATING）。超えたら認証タイムアウトとして拒否する（AC-022） */
export const AUTH_WAIT_TIMEOUT_MS = 5 * 60_000;

/** 実行を許可してから結果の報告を待つ時間。超えたら確認不能（UNKNOWN）として記録する（要件 7.5） */
export const RESULT_WAIT_TIMEOUT_MS = 60_000;

/** 操作処理フローのログイベント名 */
export const OPERATION_FLOW_EVENTS = {
	detected: 'operation.detected',
	duplicate: 'operation.duplicate_rejected',
	decided: 'operation.decided',
	authRequested: 'operation.auth_requested',
	authResult: 'operation.auth_result',
	revalidated: 'operation.revalidated',
	permitted: 'operation.permitted',
	rejectedRequest: 'operation.request_rejected',
	verified: 'operation.result_verified',
	completed: 'operation.completed',
} as const;

/** 削除系で、画面情報から保護判定できる操作（要件 7.2） */
const SCREEN_EVALUATED_OPERATIONS = ['TRASH', 'PERMANENT_DELETE', 'DELETE_SHARED_DRIVE'] as const;
type ScreenEvaluatedOperation = (typeof SCREEN_EVALUATED_OPERATIONS)[number];

const isScreenEvaluated = (operation: OperationType): operation is ScreenEvaluatedOperation =>
	(SCREEN_EVALUATED_OPERATIONS as readonly OperationType[]).includes(operation);

/** 検知経路。初期版は Content Script からのメッセージだけ（要件 FR-027 の検知経路） */
const DETECTION_ROUTE = 'CONTENT_SCRIPT';

/** 実行結果の確認を待つ操作のログに残す確認方法（要件 FR-027） */
const RESULT_TIMEOUT_METHOD = 'RESULT_REPORT_TIMEOUT';

type AuthResultSummary =
	| 'NOT_REQUIRED'
	| 'PENDING'
	| 'SUCCEEDED'
	| 'FAILED'
	| 'RATE_LIMITED'
	| 'CANCELLED'
	| 'TIMEOUT'
	| 'ERROR';

/** 操作実行ログ（FR-027）の項目。最終結果のログにまとめて記録する */
type FlowSummary = {
	protectionDecision: OperationDecision | null;
	protectionStatus: ProtectionStatus | null;
	protectedCount: number | null;
	authRequired: boolean;
	authResult: AuthResultSummary;
	authMethod: 'password' | null;
	grantIssueResult: 'NOT_REQUIRED' | 'PENDING' | 'ISSUED' | 'FAILED';
	grantConsumeResult: 'NOT_REQUIRED' | 'PENDING' | 'CONSUMED' | 'FAILED';
	/** 操作を許可したか。実際の成功（executionResult）とは区別する */
	permitted: boolean;
	executionResult: ResultType | null;
	verificationMethod: string | null;
	/** ログの永続化に異常があったか（FR-044 の警告付き継続を含む） */
	logWarning: boolean;
};

type ProtectionAssessment = {
	readonly decision: OperationDecision;
	readonly protectionStatus: ProtectionStatus;
	readonly protectedCount: number | null;
	/** 拒否した場合の結果種別と理由 */
	readonly denial: { readonly result: 'BLOCKED' | 'TIMEOUT'; readonly errorCode: ErrorCode } | null;
	readonly reasonCode: string;
	/** 再検証で比較する保護判定の内容 */
	readonly fingerprint: string | null;
	readonly impact: DeletionImpactEvaluation | null;
};

type Session = {
	readonly operationId: string;
	readonly recordId: string;
	/** 一連の処理の Trace。OPERATION_EVALUATE の Trace ID を引き継ぐ */
	readonly trace: TraceContext;
	readonly tabId: number;
	readonly documentId: string;
	readonly operation: OperationType;
	readonly requestedAccountId: string | null;
	readonly targets: readonly OperationTarget[];
	readonly screen: ScreenContext;
	readonly resourceIds: readonly string[];
	readonly detectedAtMs: number;
	/** 実行を許可した時刻。これより前の観測は結果の確認に使わない */
	permittedAtMs: number | null;
	status: OperationStatus;
	queue: Promise<void>;
	timer: ReturnType<typeof setTimeout> | null;
	accountId: string | null;
	policyRevision: number | null;
	assessment: ProtectionAssessment | null;
	authRequestId: string | null;
	authView: AuthRequestView | null;
	grantId: string | null;
	readonly summary: FlowSummary;
};

type Finish = {
	readonly status: TerminalOperationStatus;
	readonly result: OperationOutcomeResult;
	readonly errorCode: ErrorCode | null;
	readonly error?: unknown;
	readonly message: string;
};

/** 送信元のうち、操作の文脈として照合する値 */
export type OperationSender = Pick<VerifiedSender, 'tabId' | 'documentId'>;

export type OperationMessageInput<P> = {
	readonly operationId: string;
	readonly trace: TraceContext;
	readonly sender: OperationSender;
	readonly payload: P;
};

/** 認証画面から受け取るパスワード。秘密情報のため値は検証・照合以外に使わない */
const PasswordInputSchema = z.string().min(1);

export type OperationOrchestratorDependencies = {
	readonly records: Pick<OperationRecordManager, 'start' | 'updateStatus' | 'complete'>;
	readonly accountManager: Pick<AccountManager, 'getCurrentAccount'>;
	readonly hierarchy: Pick<HierarchyResolutionService, 'evaluateDeletion'>;
	/** 認証画面の表示（適用ルールの表示名）に使う保護対象の一覧 */
	readonly loadRules: (
		accountId: string,
		trace: TraceContext,
	) => Promise<readonly ProtectedResource[]>;
	/** 保護ルールのリビジョン（要件 12.10）。認証許可に紐付け、変更を検知する */
	readonly loadProtectionRevision: (trace: TraceContext) => Promise<number>;
	readonly authorizationManager: Pick<AuthorizationManager, 'issue' | 'consume' | 'revoke'>;
	readonly passwordVerifier: Pick<RateLimitedPasswordVerifier, 'verify'>;
	/** 追加認証画面を開く。開けない場合は reject する（操作は拒否する） */
	readonly openAuthPage: (requestId: string, trace: TraceContext) => Promise<void>;
	/** 実行結果の確認（要件 7.5）。確認手段は差し替え可能 */
	readonly resultVerifier: OperationResultVerifier;
	/** ログ永続化の状態（FR-044） */
	readonly getLogHealth: () => LogPersistenceHealth;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
	/** タイムアウト処理など、呼び出し元に返せない失敗の通知先 */
	readonly onError: (error: unknown) => void;
	readonly authTimeoutMs?: number;
	readonly resultTimeoutMs?: number;
	readonly grantTtlMs?: number;
};

export type ExecutionDecision = ResponsePayload<'OPERATION_EXECUTE'>;

export type OperationOrchestrator = {
	/** 検知した操作を保護判定し、許可・認証要求・拒否を返す（要件 7.3 の 3〜13） */
	evaluate(
		input: OperationMessageInput<RequestPayload<'OPERATION_EVALUATE'>>,
	): Promise<ResponsePayload<'OPERATION_EVALUATE'>>;
	/** 認証画面に表示する認証要求を返し、認証中（AUTHENTICATING）にする。無効な要求なら null */
	loadAuthRequest(requestId: string): Promise<AuthRequestView | null>;
	/** パスワードで認証し、成功したら再検証して認証許可を発行する（要件 7.3 の 14〜16） */
	submitPassword(requestId: string, password: unknown): Promise<AuthSubmitResult>;
	/** 認証をキャンセルする。認証待ちでなければ何もしない（AC-021・AC-038） */
	cancelAuthentication(requestId: string, reason: AuthCancelReason): Promise<void>;
	/** 再実行の文脈で認証許可を消費し、1回だけ許可する（要件 7.3 の 17〜18、FR-014） */
	execute(
		input: OperationMessageInput<RequestPayload<'OPERATION_EXECUTE'>>,
	): Promise<ExecutionDecision>;
	/** 実行結果の報告を確認して最終結果を記録する（要件 7.3 の 19〜20） */
	reportResult(
		input: OperationMessageInput<RequestPayload<'OPERATION_RESULT'>>,
	): Promise<ResponsePayload<'OPERATION_RESULT'>>;
	/** 処理中の操作の状態（テスト・診断用） */
	getStatus(operationId: string): OperationStatus | null;
};

const DENY_UNKNOWN: ResponsePayload<'OPERATION_EVALUATE'> = { status: 'UNKNOWN', decision: 'DENY' };

/** 保護判定の内容を比較できる形にする。対象ごとの判定と、影響を受ける保護対象 */
const fingerprintOf = (impact: DeletionImpactEvaluation): string =>
	JSON.stringify([
		impact.decision,
		impact.items.map((item) => [item.target.resourceId, item.status, item.protection.status]),
		impact.affectedProtectedResources.map((resource) => resource.ruleId).sort(),
	]);

const protectionStatusOf = (
	protectionClass: ProtectionClass,
	impact: DeletionImpactEvaluation,
): ProtectionStatus => {
	switch (protectionClass) {
		// 所属フォルダ不明は保護状態を確定できないため UNKNOWN のまま、認証を要求する（要件 10.4）
		case 'UNKNOWN':
		case 'FOLDER_UNOBSERVABLE':
			return 'UNKNOWN';
		case 'UNPROTECTED':
			return 'UNPROTECTED';
		case 'PROTECTED': {
			const statuses = impact.items.map((item) => item.protection.status);
			// 子孫の保護対象を間接的に削除する場合は、削除される保護対象を直接失うため DIRECT とする
			return statuses.includes('INHERITED') && !statuses.includes('DIRECT')
				? 'INHERITED'
				: 'DIRECT';
		}
	}
};

const driveOf = (screen: ScreenContext): { kind: DriveKind; name: string | null } => {
	switch (screen.viewType) {
		case 'MY_DRIVE':
			return { kind: 'MY_DRIVE', name: null };
		case 'SHARED_DRIVE':
			return { kind: 'SHARED_DRIVE', name: null };
		default:
			return { kind: 'UNKNOWN', name: null };
	}
};

export const createOperationOrchestrator = (
	deps: OperationOrchestratorDependencies,
): OperationOrchestrator => {
	const { records, accountManager, hierarchy, authorizationManager, logger, now, generateId } =
		deps;
	const authTimeoutMs = deps.authTimeoutMs ?? AUTH_WAIT_TIMEOUT_MS;
	const resultTimeoutMs = deps.resultTimeoutMs ?? RESULT_WAIT_TIMEOUT_MS;
	const grantTtlMs = deps.grantTtlMs ?? GRANT_TTL_MS;

	/** 処理中の操作（operationId → 状態）。メモリ上だけに持ち、再起動後は中断として扱う（#31） */
	const sessions = new Map<string, Session>();
	/** 認証要求 ID → operationId */
	const authRequests = new Map<string, string>();

	const childTrace = (session: Session) => createChildTraceContext(session.trace, generateId);

	/** 同じ操作への処理を直列化する。task の失敗は呼び出し元にそのまま返す */
	const exclusive = <T>(session: Session, task: () => Promise<T>): Promise<T> => {
		const run = session.queue.then(task);
		session.queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	};

	const isLive = (session: Session) => sessions.get(session.operationId) === session;

	const clearTimer = (session: Session) => {
		if (session.timer !== null) {
			clearTimeout(session.timer);
			session.timer = null;
		}
	};

	/**
	 * フローのログを記録する。永続化できなかった場合は false を返す
	 * （失敗の通知と緊急ログへの退避は LogSink 側で済んでいる）。
	 * 保護対象の操作では、呼び出し側が false を拒否の理由にする（FR-044）。
	 */
	const logFlow = async (session: Session, input: Omit<LogInput, 'operationId'>) => {
		const outcome = await recordRequiredLog(logger, {
			operationId: session.operationId,
			accountId: session.accountId ?? session.requestedAccountId,
			resourceIds: session.resourceIds,
			operation: session.operation,
			...input,
		});
		if (!outcome.persisted) session.summary.logWarning = true;
		return outcome.persisted;
	};

	const advance = async (session: Session, to: OperationStatus) => {
		if (isTerminalOperationStatus(to) || !canTransitionOperation(session.status, to)) {
			throw new AppError(
				'UNKNOWN_ERROR',
				`Invalid operation state transition: ${session.status} -> ${to}`,
			);
		}
		await records.updateStatus(session.recordId, to, session.trace);
		session.status = to;
	};

	const summaryContext = (session: Session, finish: Finish) => {
		const { summary } = session;
		return {
			finalStatus: finish.status,
			detectedAt: new Date(session.detectedAtMs).toISOString(),
			detectionRoute: DETECTION_ROUTE,
			blockResult: 'BLOCKED_PENDING',
			tabId: session.tabId,
			resourceCount: session.resourceIds.length,
			protectedCount: summary.protectedCount,
			protectionDecision: summary.protectionDecision,
			protectionStatus: summary.protectionStatus,
			authRequired: summary.authRequired,
			authResult: summary.authResult,
			authMethod: summary.authMethod,
			grantIssueResult: summary.grantIssueResult,
			grantConsumeResult: summary.grantConsumeResult,
			permitted: summary.permitted,
			executionResult: summary.executionResult,
			verificationMethod: summary.verificationMethod,
			logWarning: summary.logWarning,
		};
	};

	/** 終了状態にして最終結果を記録する（要件 7.3 の 20、FR-027） */
	const finish = async (session: Session, input: Finish): Promise<void> => {
		clearTimer(session);
		sessions.delete(session.operationId);
		if (session.authRequestId !== null) authRequests.delete(session.authRequestId);
		if (!canTransitionOperation(session.status, input.status)) {
			throw new AppError(
				'UNKNOWN_ERROR',
				`Invalid operation state transition: ${session.status} -> ${input.status}`,
			);
		}
		if (session.grantId !== null && session.summary.grantConsumeResult !== 'CONSUMED') {
			// 消費せずに終わる操作の許可は失効させる（失効済み・期限切れなら何もしない）
			await authorizationManager.revoke(
				{ kind: 'grant', grantId: session.grantId },
				'CONTEXT_CHANGED',
			);
		}
		await records.complete(
			session.recordId,
			{ status: input.status, result: input.result },
			session.trace,
		);
		session.status = input.status;
		const completed = input.status === 'COMPLETED';
		await logger.log({
			level: completed ? 'INFO' : input.status === 'FAILED' ? 'ERROR' : 'WARN',
			category: 'OPERATION',
			event: OPERATION_FLOW_EVENTS.completed,
			message: input.message,
			result: input.result,
			trace: childTrace(session),
			operationId: session.operationId,
			accountId: session.accountId ?? session.requestedAccountId,
			resourceIds: session.resourceIds,
			operation: session.operation,
			durationMs: Math.max(0, now() - session.detectedAtMs),
			...(input.error === undefined ? {} : { error: input.error }),
			...(input.errorCode === null ? {} : { errorCode: input.errorCode }),
			context: summaryContext(session, input),
		});
	};

	/** 例外で処理を続けられない場合は FAILED で終える（Fail Closed） */
	const fail = async (session: Session, error: unknown): Promise<ErrorCode> => {
		const errorCode = normalizeError(error).code;
		if (isLive(session)) {
			await finish(session, {
				status: 'FAILED',
				result: 'FAILURE',
				errorCode,
				error,
				message: '操作の処理に失敗したため許可しませんでした',
			});
		}
		return errorCode;
	};

	const schedule = (
		session: Session,
		ms: number,
		waitingFor: readonly OperationStatus[],
		outcome: () => Finish,
	) => {
		clearTimer(session);
		session.timer = setTimeout(() => {
			session.timer = null;
			exclusive(session, async () => {
				if (!isLive(session) || !waitingFor.includes(session.status)) return;
				await finish(session, outcome());
			}).catch(deps.onError);
		}, ms);
	};

	/** 保護判定（要件 7.3 の 7〜9）。#38 の階層解決（10秒タイムアウト）と #36 のマトリクスで決める */
	const assessProtection = async (
		session: Session,
		accountId: string,
		trace: TraceContext,
	): Promise<ProtectionAssessment> => {
		const deny = (errorCode: ErrorCode, reasonCode: string): ProtectionAssessment => ({
			decision: 'DENY',
			protectionStatus: 'UNKNOWN',
			protectedCount: null,
			denial: { result: 'BLOCKED', errorCode },
			reasonCode,
			fingerprint: null,
			impact: null,
		});
		const { operation, targets } = session;
		if (!isScreenEvaluated(operation)) {
			// 判定に必要な情報（ゴミ箱の一覧・移動先など）をメッセージで受け取れない操作は判定不能（Fail Closed）
			return deny('PROTECTION_UNKNOWN', 'UNSUPPORTED_OPERATION');
		}
		if (
			operation === 'DELETE_SHARED_DRIVE' &&
			!(targets.length === 1 && targets[0]?.resourceType === 'drive')
		) {
			return deny('RESOURCE_UNRESOLVED', 'INVALID_TARGETS');
		}
		const outcome = await hierarchy.evaluateDeletion(
			{
				accountId,
				targets: targets.map((target) => ({
					accountId,
					resourceId: target.resourceId,
					resourceType: target.resourceType,
				})),
				screen: session.screen,
			},
			trace,
		);
		if (outcome.status === 'TIMEOUT') {
			// 保護判定のタイムアウトは判定不能として拒否する（AC-040）
			return {
				decision: 'DENY',
				protectionStatus: 'UNKNOWN',
				protectedCount: null,
				denial: { result: 'TIMEOUT', errorCode: outcome.errorCode },
				reasonCode: 'EVALUATION_TIMEOUT',
				fingerprint: null,
				impact: null,
			};
		}
		const { impact } = outcome;
		const protectionClass = classifyDeletionImpact(impact);
		const decision = decideByMatrix(operation, protectionClass);
		return {
			decision,
			protectionStatus: protectionStatusOf(protectionClass, impact),
			protectedCount: impact.protectedCount,
			denial:
				decision === 'DENY'
					? { result: 'BLOCKED', errorCode: impact.errorCode ?? 'PROTECTION_UNKNOWN' }
					: null,
			reasonCode: impact.reasonCode,
			fingerprint: fingerprintOf(impact),
			impact,
		};
	};

	/** 認証画面に表示する認証要求を組み立てる。組み立てられない場合は null（認証させない） */
	const buildView = async (
		session: Session,
		requestId: string,
		accountId: string,
		email: string,
		impact: DeletionImpactEvaluation,
		trace: TraceContext,
	): Promise<AuthRequestView | null> => {
		const rules = await deps.loadRules(accountId, trace);
		const built = buildAuthRequestView({
			requestId,
			operation: session.operation,
			account: { accountId, email },
			drive: driveOf(session.screen),
			targetNames: new Map(session.targets.map((target) => [target.resourceId, target.name])),
			impact,
			rules,
		});
		return built.ok ? built.view : null;
	};

	const evaluate: OperationOrchestrator['evaluate'] = async ({
		operationId,
		trace: messageTrace,
		sender,
		payload,
	}) => {
		const trace = createChildTraceContext(messageTrace, generateId);
		if (sessions.has(operationId)) {
			// 同じ操作識別子の再送は、既存の操作を上書きさせずに拒否する
			await logger.log({
				level: 'WARN',
				category: 'SECURITY',
				event: OPERATION_FLOW_EVENTS.duplicate,
				message: '処理中の操作と同じ識別子の判定要求を拒否しました',
				result: 'BLOCKED',
				errorCode: 'PROTECTION_BLOCKED',
				trace,
				operationId,
				operation: payload.operation,
				context: { tabId: sender.tabId },
			});
			return DENY_UNKNOWN;
		}

		const detectedAtMs = now();
		const resourceIds = payload.targets.map((target) => target.resourceId);
		// 操作識別子・Trace ID は Content Script が遮断時に発行したものを使う（要件 7.3 の 3）
		const record = await records.start({
			operation: payload.operation,
			accountId: payload.accountId,
			resourceIds,
			trace,
			status: 'DETECTED',
		});
		const session: Session = {
			operationId,
			recordId: record.id,
			trace,
			tabId: sender.tabId,
			documentId: sender.documentId,
			operation: payload.operation,
			requestedAccountId: payload.accountId,
			targets: payload.targets,
			screen: payload.screen,
			resourceIds,
			detectedAtMs,
			status: 'DETECTED',
			queue: Promise.resolve(),
			timer: null,
			accountId: null,
			policyRevision: null,
			assessment: null,
			authRequestId: null,
			authView: null,
			grantId: null,
			permittedAtMs: null,
			summary: {
				protectionDecision: null,
				protectionStatus: null,
				protectedCount: null,
				authRequired: false,
				authResult: 'NOT_REQUIRED',
				authMethod: null,
				grantIssueResult: 'NOT_REQUIRED',
				grantConsumeResult: 'NOT_REQUIRED',
				permitted: false,
				executionResult: null,
				verificationMethod: null,
				logWarning: false,
			},
		};
		sessions.set(operationId, session);

		return exclusive(session, async () => {
			try {
				return await runEvaluation(session);
			} catch (error) {
				await fail(session, error);
				return DENY_UNKNOWN;
			}
		});
	};

	const denyEvaluation = async (
		session: Session,
		errorCode: ErrorCode,
		result: 'BLOCKED' | 'TIMEOUT',
		status: ProtectionStatus,
		message: string,
	): Promise<ResponsePayload<'OPERATION_EVALUATE'>> => {
		session.summary.protectionDecision = 'DENY';
		session.summary.protectionStatus = status;
		await finish(session, { status: 'DENIED', result, errorCode, message });
		return { status, decision: 'DENY' };
	};

	const runEvaluation = async (
		session: Session,
	): Promise<ResponsePayload<'OPERATION_EVALUATE'>> => {
		const { trace } = session;
		// 操作開始ログ（要件 7.3 の 4）
		await logFlow(session, {
			level: 'INFO',
			category: 'OPERATION',
			event: OPERATION_FLOW_EVENTS.detected,
			message: '削除操作を検知し、判定まで遮断しました',
			result: 'STARTED',
			trace,
			context: {
				tabId: session.tabId,
				detectionRoute: DETECTION_ROUTE,
				resourceCount: session.resourceIds.length,
				viewType: session.screen.viewType,
			},
		});
		await advance(session, 'BLOCKED_PENDING');
		await advance(session, 'RESOLVING');

		// 対象アカウントの特定（要件 7.3 の 5、FR-021）。画面の申告とタブの識別結果が一致しなければ拒否する
		const current = accountManager.getCurrentAccount(session.tabId);
		if (current.status !== 'identified' || session.requestedAccountId === null) {
			return denyEvaluation(
				session,
				'ACCOUNT_UNRESOLVED',
				'BLOCKED',
				'UNKNOWN',
				'操作中のアカウントを特定できないため拒否しました',
			);
		}
		if (current.account.id !== session.requestedAccountId) {
			return denyEvaluation(
				session,
				'ACCOUNT_MISMATCH',
				'BLOCKED',
				'UNKNOWN',
				'操作中のアカウントが一致しないため拒否しました',
			);
		}
		const accountId = current.account.id;
		session.accountId = accountId;

		// 対象リソース集合の特定と保護判定（要件 7.3 の 6〜9）
		await advance(session, 'EVALUATING');
		session.policyRevision = await deps.loadProtectionRevision(trace);
		let assessment = await assessProtection(session, accountId, trace);
		session.assessment = assessment;

		// ログを永続化できない間は、保護対象・判定不能の削除を許可しない（FR-044）
		if (assessment.decision !== 'DENY') {
			const policy = evaluateDeletionUnderLogFailure(
				deps.getLogHealth(),
				assessment.protectionStatus,
			);
			if (policy === 'DENY') {
				assessment = {
					...assessment,
					decision: 'DENY',
					denial: { result: 'BLOCKED', errorCode: 'LOG_PERSIST_FAILED' },
				};
			} else if (policy === 'ALLOW_WITH_WARNING') {
				session.summary.logWarning = true;
			}
		}
		session.summary.protectionDecision = assessment.decision;
		session.summary.protectionStatus = assessment.protectionStatus;
		session.summary.protectedCount = assessment.protectedCount;

		// 判定結果の記録（要件 7.3 の 10）
		const decidedLogged = await logFlow(session, {
			level: assessment.decision === 'DENY' ? 'WARN' : 'INFO',
			category: 'OPERATION',
			event: OPERATION_FLOW_EVENTS.decided,
			message: '操作の扱いを判定しました',
			result: assessment.decision === 'DENY' ? 'BLOCKED' : 'SUCCESS',
			trace: childTrace(session),
			...(assessment.denial === null ? {} : { errorCode: assessment.denial.errorCode }),
			context: {
				decision: assessment.decision,
				protectionStatus: assessment.protectionStatus,
				protectedCount: assessment.protectedCount,
				reasonCode: assessment.reasonCode,
				policyRevision: session.policyRevision,
			},
		});
		if (assessment.denial !== null) {
			return denyEvaluation(
				session,
				assessment.denial.errorCode,
				assessment.denial.result,
				assessment.protectionStatus,
				'保護判定の結果、操作を拒否しました',
			);
		}
		if (!decidedLogged && assessment.protectionStatus !== 'UNPROTECTED') {
			return denyEvaluation(
				session,
				'LOG_PERSIST_FAILED',
				'BLOCKED',
				assessment.protectionStatus,
				'判定結果を記録できないため拒否しました',
			);
		}

		if (assessment.decision === 'ALLOW') {
			// 非保護の操作は再実行・再操作を許可する（要件 7.3 の 11）
			await permit(session);
			return { status: assessment.protectionStatus, decision: 'ALLOW' };
		}

		// 保護対象は追加認証を要求する（要件 7.3 の 12）
		const requestId = generateId();
		const view =
			assessment.impact === null
				? null
				: await buildView(
						session,
						requestId,
						accountId,
						current.account.email,
						assessment.impact,
						trace,
					);
		if (view === null) {
			return denyEvaluation(
				session,
				'AUTH_VERIFICATION_FAILED',
				'BLOCKED',
				assessment.protectionStatus,
				'認証画面に表示する内容を確定できないため拒否しました',
			);
		}
		session.authRequestId = requestId;
		session.authView = view;
		session.summary.authRequired = true;
		session.summary.authResult = 'PENDING';
		session.summary.grantIssueResult = 'PENDING';
		session.summary.grantConsumeResult = 'PENDING';
		await advance(session, 'AUTH_REQUIRED');
		authRequests.set(requestId, session.operationId);
		schedule(session, authTimeoutMs, ['AUTH_REQUIRED', 'AUTHENTICATING'], () =>
			authTimeoutFinish(session),
		);
		await logFlow(session, {
			level: 'INFO',
			category: 'AUTH',
			event: OPERATION_FLOW_EVENTS.authRequested,
			message: '保護対象の操作のため追加認証を要求しました',
			result: 'SUCCESS',
			trace: childTrace(session),
			context: { authMethod: view.authMethod, protectedCount: view.protectedCount },
		});
		await deps.openAuthPage(requestId, childTrace(session));
		return { status: assessment.protectionStatus, decision: 'REQUIRE_AUTH' };
	};

	/** 実行を許可する（要件 7.3 の 18）。実際の成功とは別に、許可したことを記録する */
	const permit = async (session: Session) => {
		await advance(session, 'EXECUTING');
		session.summary.permitted = true;
		session.permittedAtMs = now();
		schedule(session, resultTimeoutMs, ['EXECUTING'], () => {
			session.summary.verificationMethod = RESULT_TIMEOUT_METHOD;
			return {
				status: 'UNKNOWN',
				result: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
				message: '実行結果の報告がないため結果を確認できませんでした',
			};
		});
		await logFlow(session, {
			level: 'INFO',
			category: 'OPERATION',
			event: OPERATION_FLOW_EVENTS.permitted,
			message: '操作の実行を1回許可しました（実行結果は未確認）',
			result: 'SUCCESS',
			trace: childTrace(session),
			context: {
				tabId: session.tabId,
				authRequired: session.summary.authRequired,
				grantConsumeResult: session.summary.grantConsumeResult,
			},
		});
	};

	const authTimeoutFinish = (session: Session): Finish => {
		session.summary.authResult = 'TIMEOUT';
		return {
			status: 'DENIED',
			result: 'TIMEOUT',
			errorCode: 'AUTH_TIMEOUT',
			message: '追加認証がタイムアウトしたため拒否しました',
		};
	};

	const authSession = (requestId: string): Session | null => {
		const operationId = authRequests.get(requestId);
		const session = operationId === undefined ? undefined : sessions.get(operationId);
		return session ?? null;
	};

	const loadAuthRequest: OperationOrchestrator['loadAuthRequest'] = async (requestId) => {
		const session = authSession(requestId);
		if (session === null) return null;
		return exclusive(session, async () => {
			if (!isLive(session) || session.authView === null) return null;
			if (session.status === 'AUTH_REQUIRED') {
				try {
					await advance(session, 'AUTHENTICATING');
				} catch (error) {
					await fail(session, error);
					return null;
				}
			}
			return session.status === 'AUTHENTICATING' ? session.authView : null;
		});
	};

	const logAuthResult = (
		session: Session,
		result: Exclude<ResultType, 'STARTED'>,
		errorCode: ErrorCode | null,
		reason: string,
	) =>
		logFlow(session, {
			level: result === 'SUCCESS' ? 'INFO' : 'WARN',
			category: 'AUTH',
			event: OPERATION_FLOW_EVENTS.authResult,
			message: '追加認証の結果を受け取りました',
			result,
			trace: childTrace(session),
			...(errorCode === null ? {} : { errorCode }),
			context: { authMethod: 'password', reason },
		});

	/**
	 * 認証後の再検証（要件 7.3 の 15、FR-014）。
	 * アカウント・保護ルールのリビジョン・対象と保護状態を確認する。
	 * タブ・ドキュメントは再実行時の送信元と認証許可の照合で確認する。
	 */
	const revalidate = async (
		session: Session,
	): Promise<{ readonly errorCode: ErrorCode; readonly result: 'BLOCKED' | 'TIMEOUT' } | null> => {
		const trace = childTrace(session);
		const checked = async (
			errorCode: ErrorCode | null,
			result: 'BLOCKED' | 'TIMEOUT' = 'BLOCKED',
		) => {
			await logFlow(session, {
				level: errorCode === null ? 'INFO' : 'WARN',
				category: 'AUTHORIZATION',
				event: OPERATION_FLOW_EVENTS.revalidated,
				message:
					errorCode === null
						? '認証後の再検証に成功しました'
						: '認証後の再検証で不一致を検出しました',
				result: errorCode === null ? 'SUCCESS' : result,
				trace,
				...(errorCode === null ? {} : { errorCode }),
				context: { tabId: session.tabId, policyRevision: session.policyRevision },
			});
			return errorCode === null ? null : { errorCode, result };
		};
		const current = accountManager.getCurrentAccount(session.tabId);
		if (current.status !== 'identified') return checked('ACCOUNT_UNRESOLVED');
		if (current.account.id !== session.accountId) return checked('ACCOUNT_MISMATCH');
		const revision = await deps.loadProtectionRevision(trace);
		if (revision !== session.policyRevision) return checked('CONFIG_CHANGED');
		const reassessed = await assessProtection(session, current.account.id, trace);
		if (reassessed.denial?.result === 'TIMEOUT') return checked('PROTECTION_UNKNOWN', 'TIMEOUT');
		if (
			reassessed.decision !== 'REQUIRE_AUTH' ||
			reassessed.fingerprint !== session.assessment?.fingerprint
		) {
			return checked('TARGET_CHANGED');
		}
		return checked(null);
	};

	const submitPassword: OperationOrchestrator['submitPassword'] = async (requestId, password) => {
		const session = authSession(requestId);
		if (session === null) return { status: 'EXPIRED' };
		return exclusive(session, async (): Promise<AuthSubmitResult> => {
			if (!isLive(session) || session.status !== 'AUTHENTICATING') return { status: 'EXPIRED' };
			try {
				return await authenticate(session, password);
			} catch (error) {
				session.summary.authResult = 'ERROR';
				return { status: 'ERROR', errorCode: await fail(session, error) };
			}
		});
	};

	const authenticate = async (session: Session, password: unknown): Promise<AuthSubmitResult> => {
		session.summary.authMethod = 'password';
		const parsed = PasswordInputSchema.safeParse(password);
		const verified = parsed.success
			? await deps.passwordVerifier.verify(parsed.data, childTrace(session))
			: ({ status: 'FAILURE', reason: 'MISMATCH' } as const);

		if (verified.status === 'RATE_LIMITED') {
			// 待機中は照合しない。認証待ちのまま、操作は許可しない（FR-016）
			session.summary.authResult = 'RATE_LIMITED';
			await logAuthResult(session, 'BLOCKED', 'AUTH_RATE_LIMITED', 'rate_limited');
			return { status: 'RATE_LIMITED', retryAfterMs: verified.retryAfterMs };
		}
		if (verified.status === 'FAILURE') {
			session.summary.authResult = 'FAILED';
			if (verified.reason === 'NOT_REGISTERED') {
				// 認証器を利用できないため、この操作は拒否する（FR-016）
				await logAuthResult(session, 'FAILURE', 'AUTHENTICATOR_UNAVAILABLE', 'not_registered');
				await finish(session, {
					status: 'DENIED',
					result: 'BLOCKED',
					errorCode: 'AUTHENTICATOR_UNAVAILABLE',
					message: '認証器を利用できないため拒否しました',
				});
				return { status: 'FAILED', reason: 'NOT_REGISTERED' };
			}
			// 認証失敗では操作を許可しない（AC-020）。再入力は待機時間の制御の範囲で受け付ける
			await logAuthResult(session, 'FAILURE', 'AUTH_FAILED', 'mismatch');
			return { status: 'FAILED', reason: 'MISMATCH' };
		}

		session.summary.authResult = 'SUCCEEDED';
		// 認証成功のログを残せない場合は許可しない（FR-044、AC-045）
		if (!(await logAuthResult(session, 'SUCCESS', null, 'verified'))) {
			session.summary.grantIssueResult = 'FAILED';
			await finish(session, {
				status: 'DENIED',
				result: 'BLOCKED',
				errorCode: 'LOG_PERSIST_FAILED',
				message: '認証結果を記録できないため拒否しました',
			});
			return { status: 'ERROR', errorCode: 'LOG_PERSIST_FAILED' };
		}

		const mismatch = await revalidate(session);
		if (mismatch !== null) {
			session.summary.grantIssueResult = 'FAILED';
			await finish(session, {
				status: 'DENIED',
				result: mismatch.result,
				errorCode: mismatch.errorCode,
				message: '認証後の再検証で操作の文脈が変わっていたため拒否しました',
			});
			return { status: 'EXPIRED' };
		}

		// 認証許可の発行（要件 7.3 の 16）
		const issued = await authorizationManager.issue(
			{
				accountId: session.accountId,
				resourceIds: session.resourceIds,
				operation: session.operation,
				tabId: session.tabId,
				documentId: session.documentId,
				operationId: session.operationId,
				targetSnapshotHash: await snapshotHash(session),
				policyRevision: session.policyRevision,
			},
			childTrace(session),
		);
		if (!issued.ok) {
			session.summary.grantIssueResult = 'FAILED';
			await finish(session, {
				status: 'DENIED',
				result: 'BLOCKED',
				errorCode: issued.errorCode,
				message: '認証許可を発行できないため拒否しました',
			});
			return { status: 'ERROR', errorCode: issued.errorCode };
		}
		session.grantId = issued.grant.id;
		session.summary.grantIssueResult = 'ISSUED';
		await advance(session, 'AUTHORIZED');
		schedule(session, grantTtlMs, ['AUTHORIZED'], () => ({
			status: 'EXPIRED',
			result: 'TIMEOUT',
			errorCode: 'GRANT_EXPIRED',
			message: '認証許可の有効期限内に再実行されなかったため失効しました',
		}));
		return { status: 'AUTHORIZED' };
	};

	const snapshotHash = (session: Session) =>
		computeTargetSnapshotHash({
			operation: session.operation,
			accountId: session.accountId ?? '',
			targets: session.targets,
			screen: session.screen,
		});

	const cancelAuthentication: OperationOrchestrator['cancelAuthentication'] = async (
		requestId,
		reason,
	) => {
		const session = authSession(requestId);
		if (session === null) return;
		await exclusive(session, async () => {
			if (
				!isLive(session) ||
				(session.status !== 'AUTH_REQUIRED' && session.status !== 'AUTHENTICATING')
			) {
				// 認証済み・終了済みの操作では、画面を閉じても何もしない
				return;
			}
			const failedBefore = session.summary.authResult === 'FAILED';
			if (!failedBefore) session.summary.authResult = 'CANCELLED';
			await logAuthResult(
				session,
				'CANCELLED',
				'AUTH_CANCELLED',
				reason === 'WINDOW_CLOSED' ? 'window_closed' : 'user_cancelled',
			);
			// 認証に失敗したまま閉じた場合は、認証失敗による拒否として記録する（AC-020）
			await finish(
				session,
				failedBefore
					? {
							status: 'DENIED',
							result: 'BLOCKED',
							errorCode: 'AUTH_FAILED',
							message: '追加認証に失敗したため拒否しました',
						}
					: {
							status: 'CANCELLED',
							result: 'CANCELLED',
							errorCode: 'AUTH_CANCELLED',
							message: '追加認証がキャンセルされたため操作を許可しませんでした',
						},
			);
		});
	};

	const rejectRequest = async (
		operationId: string,
		trace: TraceContext,
		sender: OperationSender,
		kind: 'execute' | 'result',
		status: OperationStatus | null,
	) => {
		await logger.log({
			level: 'WARN',
			category: 'SECURITY',
			event: OPERATION_FLOW_EVENTS.rejectedRequest,
			message: '処理中の操作の状態に合わない要求を拒否しました',
			result: 'BLOCKED',
			errorCode: kind === 'execute' ? 'GRANT_MISMATCH' : 'OPERATION_RESULT_UNKNOWN',
			trace,
			operationId,
			context: { kind, tabId: sender.tabId, status },
		});
	};

	const execute: OperationOrchestrator['execute'] = async ({
		operationId,
		trace,
		sender,
		payload,
	}) => {
		const session = sessions.get(operationId);
		const notPermitted = { permitted: false, errorCode: 'GRANT_MISMATCH' } as const;
		if (session === undefined) {
			await rejectRequest(operationId, trace, sender, 'execute', null);
			return notPermitted;
		}
		return exclusive(session, async (): Promise<ExecutionDecision> => {
			if (!isLive(session) || session.status !== 'AUTHORIZED' || session.grantId === null) {
				await rejectRequest(operationId, trace, sender, 'execute', session.status);
				return notPermitted;
			}
			try {
				return await consumeGrant(session, sender, payload, session.grantId);
			} catch (error) {
				session.summary.grantConsumeResult = 'FAILED';
				return { permitted: false, errorCode: await fail(session, error) };
			}
		});
	};

	/** 再実行時の文脈で認証許可を消費する（要件 7.3 の 17、FR-014） */
	const consumeGrant = async (
		session: Session,
		sender: OperationSender,
		payload: RequestPayload<'OPERATION_EXECUTE'>,
		grantId: string,
	): Promise<ExecutionDecision> => {
		const trace = childTrace(session);
		const current = accountManager.getCurrentAccount(sender.tabId);
		const accountId = current.status === 'identified' ? current.account.id : null;
		const deny = async (status: 'DENIED' | 'EXPIRED', errorCode: ErrorCode, message: string) => {
			session.summary.grantConsumeResult = 'FAILED';
			await finish(session, {
				status,
				result: status === 'EXPIRED' ? 'TIMEOUT' : 'BLOCKED',
				errorCode,
				message,
			});
			return { permitted: false, errorCode };
		};
		if (accountId === null || payload.accountId !== accountId) {
			return deny(
				'DENIED',
				accountId === null ? 'ACCOUNT_UNRESOLVED' : 'ACCOUNT_MISMATCH',
				'再実行時のアカウントが一致しないため拒否しました',
			);
		}
		const consumed = await authorizationManager.consume(
			grantId,
			{
				accountId,
				resourceIds: payload.targets.map((target) => target.resourceId),
				operation: payload.operation,
				tabId: sender.tabId,
				documentId: sender.documentId,
				operationId: session.operationId,
				targetSnapshotHash: await computeTargetSnapshotHash({
					operation: payload.operation,
					accountId,
					targets: payload.targets,
					screen: payload.screen,
				}),
				policyRevision: await deps.loadProtectionRevision(trace),
			},
			trace,
		);
		if (!consumed.ok) {
			return deny(
				consumed.errorCode === 'GRANT_EXPIRED' ? 'EXPIRED' : 'DENIED',
				consumed.errorCode,
				'認証許可を消費できないため拒否しました',
			);
		}
		session.summary.grantConsumeResult = 'CONSUMED';
		await permit(session);
		return { permitted: true, errorCode: null };
	};

	/**
	 * 成功の報告を受けた操作を、確認手段の観測で確認する（要件 7.5、AC-048）。
	 * 十分な証拠がなければ UNKNOWN とし、確認方法をログに残す（FR-027）。
	 */
	const verifyOnDrive = async (
		session: Session,
		reported: ReportedResultAssessment,
	): Promise<Finish> => {
		const { verification, error } = await deps.resultVerifier.verify({
			operationId: session.operationId,
			operation: session.operation,
			accountId: session.accountId,
			resourceIds: session.resourceIds,
			tabId: session.tabId,
			documentId: session.documentId,
			permittedAtMs: session.permittedAtMs ?? session.detectedAtMs,
			trace: childTrace(session),
		});
		const method = `${reported.verificationMethod}+${verification.verificationMethod}`;
		session.summary.verificationMethod = method;
		const completed = verification.status === 'COMPLETED';
		await logFlow(session, {
			level: completed ? 'INFO' : 'WARN',
			category: 'OPERATION',
			event: OPERATION_FLOW_EVENTS.verified,
			message: verification.message,
			result: verification.result,
			trace: childTrace(session),
			...(error === null ? {} : { error }),
			...(verification.errorCode === null ? {} : { errorCode: verification.errorCode }),
			context: {
				verificationMethod: method,
				evidenceKinds: verification.evidenceKinds,
				confirmedResourceIds: verification.confirmedResourceIds,
				insufficientResourceIds: verification.insufficientResourceIds,
				contradictedResourceIds: verification.contradictedResourceIds,
			},
		});
		return {
			status: verification.status,
			result: verification.result,
			errorCode: verification.errorCode,
			message: verification.message,
		};
	};

	const reportResult: OperationOrchestrator['reportResult'] = async ({
		operationId,
		trace,
		sender,
		payload,
	}) => {
		const session = sessions.get(operationId);
		if (session === undefined) {
			await rejectRequest(operationId, trace, sender, 'result', null);
			return { recorded: false };
		}
		return exclusive(session, async () => {
			if (!isLive(session) || session.status !== 'EXECUTING' || sender.tabId !== session.tabId) {
				await rejectRequest(operationId, trace, sender, 'result', session.status);
				return { recorded: false };
			}
			try {
				clearTimer(session);
				await advance(session, 'VERIFYING');
				const assessment: ReportedResultAssessment = assessReportedResult({
					expectedResourceIds: session.resourceIds,
					sameDocument: sender.documentId === session.documentId,
					report: payload,
				});
				session.summary.executionResult = payload.result;
				session.summary.verificationMethod = assessment.verificationMethod;
				// 成功の報告だけでは完了にせず、Drive 上の観測で確認する（要件 7.5）
				const outcome: Finish =
					assessment.status === 'COMPLETED'
						? await verifyOnDrive(session, assessment)
						: {
								status: assessment.status,
								result: assessment.result,
								errorCode: assessment.errorCode,
								message: assessment.message,
							};
				await finish(session, outcome);
				return { recorded: true };
			} catch (error) {
				await fail(session, error);
				throw error;
			}
		});
	};

	return {
		evaluate,
		loadAuthRequest,
		submitPassword,
		cancelAuthentication,
		execute,
		reportResult,
		getStatus: (operationId) => sessions.get(operationId)?.status ?? null,
	};
};
