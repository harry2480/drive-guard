import {
	findBindingMismatches,
	type GrantBinding,
	type GrantBindingField,
	GrantBindingSchema,
	normalizeResourceIds,
} from '@/src/authorization/grant-binding';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { LogContext } from '@/src/logging/log-context';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import { recordRequiredLog } from '@/src/logging/required-log';
import {
	type AuthorizationGrant,
	AuthorizationGrantSchema,
} from '@/src/schemas/authorization-grant';
import { UuidSchema } from '@/src/schemas/common';

/**
 * Authorization Manager（要件 11.8、FR-013、FR-014、NFR-004）。
 *
 * 認証成功を「その操作1回だけ」の使い捨て認証許可に変換し、消費時に操作の文脈を照合する。
 * - 許可はこのインスタンスのメモリ上にのみ保持し、永続化しない（要件 12.1）。
 *   Service Worker の再起動で失われ、古い許可は復元されない。
 * - 消費の判定と消費済みへの更新は await を挟まずに同期的に行うため、
 *   同じ許可を同時に消費しても成功するのは1回だけ（AC-037）。
 * - 消費後に操作が失敗しても許可は復活させない（FR-014）。
 * - 発行・消費の必須ログを永続化できない場合は許可しない（AC-045）。
 * - 未消費の許可は revoke で失効させられる（FR-015）。消費時に文脈が一致しない場合や
 *   入力の検証に失敗した場合も、その許可を失効させる。失効した許可は二度と消費できない。
 *   タブ終了・ページ遷移・アカウント切替・保護設定変更からの呼び出しは grant-revocation-triggers.ts で配線する。
 */

/** 認証許可の有効期限（要件 FR-013、AC-026） */
export const GRANT_TTL_MS = 30_000;

/**
 * 期限切れ・消費済みの許可を、リプレイ検知のためにメモリ上へ残す期間。
 * 経過後は発行時に掃除し、メモリが増え続けないようにする。
 */
export const GRANT_RETENTION_MS = 10 * 60_000;

export type AuthorizationManagerDependencies = {
	/** 必須ログの記録に使う共通 Logger */
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
};

/** 発行できなかった理由 */
export type IssueFailureCode = Extract<ErrorCode, 'GRANT_MISMATCH' | 'LOG_PERSIST_FAILED'>;

export type IssueResult =
	| { readonly ok: true; readonly grant: AuthorizationGrant }
	| { readonly ok: false; readonly errorCode: IssueFailureCode };

/** 消費できなかった理由 */
export type ConsumeFailureCode = Extract<
	ErrorCode,
	| 'GRANT_MISMATCH'
	| 'GRANT_EXPIRED'
	| 'GRANT_CONSUMED'
	| 'GRANT_REPLAY_DETECTED'
	| 'LOG_PERSIST_FAILED'
>;

/** 失効理由（FR-015）。ログに記録する */
export type GrantRevocationReason =
	/** 対象タブが閉じられた */
	| 'TAB_CLOSED'
	/** 対象タブでページ遷移・再読み込みが起きた */
	| 'PAGE_NAVIGATED'
	/** 対象タブが別のタブに置き換えられた（プリレンダリング等） */
	| 'TAB_REPLACED'
	/** 対象タブの操作中アカウントが切り替わった、または特定できなくなった */
	| 'ACCOUNT_SWITCHED'
	/** 保護設定（保護ルールのリビジョン）が変更された */
	| 'PROTECTION_SETTINGS_CHANGED'
	/** 対象リソース・選択集合・操作種別・ドキュメント等、操作の文脈が変わった */
	| 'CONTEXT_CHANGED'
	/** 認証結果・消費入力の検証に失敗した */
	| 'VERIFICATION_FAILED'
	/** 必須ログを保存できなかった */
	| 'LOG_PERSIST_FAILED';

/** 失効させる許可の範囲 */
export type GrantRevocationScope =
	| { readonly kind: 'all' }
	| { readonly kind: 'grant'; readonly grantId: string }
	| { readonly kind: 'tab'; readonly tabId: number }
	| { readonly kind: 'account'; readonly accountId: string }
	| { readonly kind: 'operation'; readonly operationId: string }
	/** 指定したリビジョン以外の保護設定に紐付いた許可 */
	| { readonly kind: 'policy_revision_other_than'; readonly revision: number };

export type RevokeResult = {
	/** 今回失効させた未消費の許可の ID */
	readonly revokedGrantIds: readonly string[];
};

export type ConsumeResult =
	| { readonly ok: true; readonly grant: AuthorizationGrant }
	| { readonly ok: false; readonly errorCode: ConsumeFailureCode };

export type AuthorizationManager = {
	/**
	 * 認証成功後に、操作の文脈へ紐付いた使い捨て許可を発行する。
	 * 入力が不正な場合、または発行ログを永続化できない場合は発行しない（Fail Closed）。
	 * trace を渡すと、操作処理フローと同じ Trace で記録する（FR-033）。
	 */
	issue(binding: unknown, trace?: TraceContext | null): Promise<IssueResult>;
	/**
	 * 許可を消費する。実行しようとしている操作の文脈がすべて一致し、期限内かつ未消費の場合のみ成功する。
	 * 失敗した場合は理由のエラーコードを返し、ログに記録する。
	 * trace を渡すと、操作処理フローと同じ Trace で記録する（FR-033）。
	 */
	consume(grantId: unknown, binding: unknown, trace?: TraceContext | null): Promise<ConsumeResult>;
	/**
	 * 範囲に該当する未消費・期限内の許可を失効させ、理由をログに記録する（FR-015）。
	 * 失効は呼び出した時点で同期的に確定し（最初の await より前）、ログの成否で取り消さない。
	 * 消費済み・期限切れ・失効済みの許可は対象外。
	 */
	revoke(scope: GrantRevocationScope, reason: GrantRevocationReason): Promise<RevokeResult>;
};

type GrantRecord = {
	grant: AuthorizationGrant;
	readonly issuedAtMs: number;
	readonly expiresAtMs: number;
	/** 失効した場合の理由。null なら失効していない */
	revokedReason: GrantRevocationReason | null;
};

const matchesScope = (grant: AuthorizationGrant, scope: GrantRevocationScope): boolean => {
	switch (scope.kind) {
		case 'all':
			return true;
		case 'grant':
			return grant.id === scope.grantId;
		case 'tab':
			return grant.tabId === scope.tabId;
		case 'account':
			return grant.accountId === scope.accountId;
		case 'operation':
			return grant.operationId === scope.operationId;
		case 'policy_revision_other_than':
			return grant.policyRevision !== scope.revision;
	}
};

const toIso = (epochMs: number): string => new Date(epochMs).toISOString();

const snapshot = (grant: AuthorizationGrant): AuthorizationGrant =>
	Object.freeze({ ...grant, resourceIds: Object.freeze([...grant.resourceIds]) as string[] });

const bindingLogFields = (binding: GrantBinding) => ({
	operationId: binding.operationId,
	accountId: binding.accountId,
	resourceIds: binding.resourceIds,
	operation: binding.operation,
});

const grantContext = (grant: AuthorizationGrant, extra: LogContext = {}): LogContext => ({
	grantId: grant.id,
	tabId: grant.tabId,
	documentId: grant.documentId,
	policyRevision: grant.policyRevision,
	expiresAt: grant.expiresAt,
	...extra,
});

export const createAuthorizationManager = (
	deps: AuthorizationManagerDependencies,
): AuthorizationManager => {
	const { logger, now, generateId } = deps;
	/** 発行済みの許可（未消費・消費済み・期限切れ）。メモリ上のみ */
	const records = new Map<string, GrantRecord>();

	const purgeStale = (currentMs: number): void => {
		for (const [id, record] of records) {
			if (currentMs - record.expiresAtMs > GRANT_RETENTION_MS) {
				records.delete(id);
			}
		}
	};

	const logRejection = async (
		errorCode: ConsumeFailureCode | IssueFailureCode,
		event: string,
		message: string,
		fields: {
			readonly binding?: GrantBinding;
			readonly grant?: AuthorizationGrant;
			readonly context?: LogContext;
			readonly trace?: TraceContext | null;
		},
	): Promise<void> => {
		const isReplay = errorCode === 'GRANT_REPLAY_DETECTED';
		// 拒否はログの成否にかかわらず確定している。永続化できなかった場合は LogSink 側で
		// 緊急ログへの退避と通知が行われるため、ここでは結果を判定に使わない
		await recordRequiredLog(logger, {
			level: isReplay ? 'ERROR' : 'WARN',
			category: isReplay ? 'SECURITY' : 'AUTHORIZATION',
			event,
			message,
			result: 'BLOCKED',
			errorCode,
			trace: fields.trace,
			...(fields.binding === undefined ? {} : bindingLogFields(fields.binding)),
			context: {
				...(fields.grant === undefined ? {} : grantContext(fields.grant)),
				...fields.context,
			},
		});
	};

	const issue = async (input: unknown, trace?: TraceContext | null): Promise<IssueResult> => {
		const parsed = GrantBindingSchema.safeParse(input);
		if (!parsed.success) {
			await logRejection('GRANT_MISMATCH', 'grant.issue_rejected', '認証許可の発行入力が不正', {
				context: { reason: 'invalid_binding' },
				trace,
			});
			return { ok: false, errorCode: 'GRANT_MISMATCH' };
		}
		const binding = parsed.data;
		const issuedAtMs = now();
		const expiresAtMs = issuedAtMs + GRANT_TTL_MS;
		const candidate = AuthorizationGrantSchema.safeParse({
			id: generateId(),
			...binding,
			resourceIds: normalizeResourceIds(binding.resourceIds),
			issuedAt: toIso(issuedAtMs),
			expiresAt: toIso(expiresAtMs),
			consumedAt: null,
		});
		if (!candidate.success) {
			await logRejection('GRANT_MISMATCH', 'grant.issue_rejected', '認証許可を生成できない', {
				binding,
				context: { reason: 'invalid_grant' },
				trace,
			});
			return { ok: false, errorCode: 'GRANT_MISMATCH' };
		}
		const grant = candidate.data;

		// 発行ログを永続化できた場合だけ許可を登録する（AC-045）
		const logged = await recordRequiredLog(logger, {
			level: 'INFO',
			category: 'AUTHORIZATION',
			event: 'grant.issued',
			message: '認証許可を発行した',
			result: 'SUCCESS',
			trace,
			...bindingLogFields(grant),
			context: grantContext(grant),
		});
		if (!logged.persisted) {
			return { ok: false, errorCode: 'LOG_PERSIST_FAILED' };
		}

		purgeStale(issuedAtMs);
		records.set(grant.id, { grant, issuedAtMs, expiresAtMs, revokedReason: null });
		return { ok: true, grant: snapshot(grant) };
	};

	/** 該当する未消費・期限内の許可を同期的に失効させ、失効させた許可を返す */
	const markRevoked = (
		scope: GrantRevocationScope,
		reason: GrantRevocationReason,
	): AuthorizationGrant[] => {
		const currentMs = now();
		const revoked: AuthorizationGrant[] = [];
		for (const record of records.values()) {
			if (
				record.grant.consumedAt === null &&
				record.revokedReason === null &&
				currentMs < record.expiresAtMs &&
				matchesScope(record.grant, scope)
			) {
				record.revokedReason = reason;
				revoked.push(record.grant);
			}
		}
		return revoked;
	};

	const logRevoked = async (
		revoked: readonly AuthorizationGrant[],
		scope: GrantRevocationScope,
		reason: GrantRevocationReason,
	): Promise<void> => {
		// 失効はログの成否にかかわらず確定している。永続化できなかった場合は
		// LogSink 側で緊急ログへの退避と通知が行われるため、結果を判定に使わない
		for (const grant of revoked) {
			await recordRequiredLog(logger, {
				level: 'INFO',
				category: 'AUTHORIZATION',
				event: 'grant.revoked',
				message: '認証許可を失効させた',
				result: 'SUCCESS',
				...bindingLogFields(grant),
				context: grantContext(grant, { revocationReason: reason, revocationScope: scope.kind }),
			});
		}
	};

	const revoke = async (
		scope: GrantRevocationScope,
		reason: GrantRevocationReason,
	): Promise<RevokeResult> => {
		const revoked = markRevoked(scope, reason);
		await logRevoked(revoked, scope, reason);
		return { revokedGrantIds: revoked.map((grant) => grant.id) };
	};

	const reject = async (
		errorCode: ConsumeFailureCode,
		message: string,
		fields: {
			readonly binding?: GrantBinding;
			readonly grant?: AuthorizationGrant;
			readonly mismatches?: readonly GrantBindingField[];
			readonly reason?: string;
			readonly trace?: TraceContext | null;
		},
	): Promise<ConsumeResult> => {
		await logRejection(errorCode, 'grant.consume_rejected', message, {
			binding: fields.binding,
			grant: fields.grant,
			trace: fields.trace,
			context: {
				...(fields.mismatches === undefined ? {} : { mismatchedFields: fields.mismatches }),
				...(fields.reason === undefined ? {} : { reason: fields.reason }),
			},
		});
		return { ok: false, errorCode };
	};

	const consume = async (
		grantIdInput: unknown,
		input: unknown,
		trace?: TraceContext | null,
	): Promise<ConsumeResult> => {
		const fail = (
			errorCode: ConsumeFailureCode,
			message: string,
			fields: Omit<Parameters<typeof reject>[2], 'trace'>,
		) => reject(errorCode, message, { ...fields, trace });
		// 判定から消費済みへの更新までは await を挟まない（同時消費で1回だけ成功させるため）。
		// await するのは消費せずに拒否する経路だけ
		const grantId = UuidSchema.safeParse(grantIdInput);
		const parsed = GrantBindingSchema.safeParse(input);
		if (!grantId.success || !parsed.success) {
			// 既存の許可に対する検証失敗は、その許可を失効させる（FR-015）
			if (grantId.success) {
				const scope = { kind: 'grant', grantId: grantId.data } as const;
				await logRevoked(markRevoked(scope, 'VERIFICATION_FAILED'), scope, 'VERIFICATION_FAILED');
			}
			return fail('GRANT_MISMATCH', '認証許可の消費入力が不正', { reason: 'invalid_input' });
		}
		const binding = parsed.data;
		const record = records.get(grantId.data);
		if (record === undefined) {
			// 未発行、Service Worker 再起動で失われた、または保持期間を過ぎた許可
			return fail('GRANT_MISMATCH', '認証許可が存在しない', {
				binding,
				reason: 'unknown_grant',
			});
		}
		const { grant } = record;
		const mismatches = findBindingMismatches(grant, binding);

		if (grant.consumedAt !== null) {
			// 同じ操作からの二重消費は GRANT_CONSUMED、別の文脈での再利用は GRANT_REPLAY_DETECTED
			return mismatches.length === 0
				? fail('GRANT_CONSUMED', '認証許可は消費済み', { binding, grant })
				: fail('GRANT_REPLAY_DETECTED', '消費済みの認証許可の再利用を検知した', {
						binding,
						grant,
						mismatches,
					});
		}
		if (record.revokedReason !== null) {
			return fail('GRANT_EXPIRED', '認証許可は失効している', {
				binding,
				grant,
				reason: `revoked:${record.revokedReason}`,
			});
		}
		if (mismatches.length > 0) {
			// 対象・選択集合・操作種別・ドキュメント等が変わった許可は失効させる（FR-015、AC-024・025）
			const scope = { kind: 'grant', grantId: grant.id } as const;
			await logRevoked(markRevoked(scope, 'CONTEXT_CHANGED'), scope, 'CONTEXT_CHANGED');
			return fail('GRANT_MISMATCH', '認証許可と操作が一致しない', {
				binding,
				grant,
				mismatches,
			});
		}
		const currentMs = now();
		// 時刻が発行時より巻き戻った場合も期限を判定できないため拒否する（Fail Closed）
		if (currentMs >= record.expiresAtMs || currentMs < record.issuedAtMs) {
			return fail('GRANT_EXPIRED', '認証許可の有効期限が切れている', {
				binding,
				grant,
				reason: currentMs < record.issuedAtMs ? 'clock_rewound' : 'expired',
			});
		}

		// 原子的に消費する。以降どのような結果になっても許可は復活させない（FR-014）
		const consumed: AuthorizationGrant = { ...grant, consumedAt: toIso(currentMs) };
		record.grant = consumed;

		const logged = await recordRequiredLog(logger, {
			level: 'INFO',
			category: 'AUTHORIZATION',
			event: 'grant.consumed',
			message: '認証許可を消費した',
			result: 'SUCCESS',
			trace,
			...bindingLogFields(consumed),
			context: grantContext(consumed),
		});
		if (!logged.persisted) {
			// 消費ログを残せない場合は操作を許可しない。許可は消費済みのまま（AC-045）
			return { ok: false, errorCode: 'LOG_PERSIST_FAILED' };
		}
		return { ok: true, grant: snapshot(consumed) };
	};

	return { issue, consume, revoke };
};
