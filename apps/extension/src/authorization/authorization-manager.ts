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
 * 失効トリガー（タブ終了・ページ遷移・設定変更など、FR-015）の配線は対象外。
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

export type ConsumeResult =
	| { readonly ok: true; readonly grant: AuthorizationGrant }
	| { readonly ok: false; readonly errorCode: ConsumeFailureCode };

export type AuthorizationManager = {
	/**
	 * 認証成功後に、操作の文脈へ紐付いた使い捨て許可を発行する。
	 * 入力が不正な場合、または発行ログを永続化できない場合は発行しない（Fail Closed）。
	 */
	issue(binding: unknown): Promise<IssueResult>;
	/**
	 * 許可を消費する。実行しようとしている操作の文脈がすべて一致し、期限内かつ未消費の場合のみ成功する。
	 * 失敗した場合は理由のエラーコードを返し、ログに記録する。
	 */
	consume(grantId: unknown, binding: unknown): Promise<ConsumeResult>;
};

type GrantRecord = {
	grant: AuthorizationGrant;
	readonly issuedAtMs: number;
	readonly expiresAtMs: number;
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
			...(fields.binding === undefined ? {} : bindingLogFields(fields.binding)),
			context: {
				...(fields.grant === undefined ? {} : grantContext(fields.grant)),
				...fields.context,
			},
		});
	};

	const issue = async (input: unknown): Promise<IssueResult> => {
		const parsed = GrantBindingSchema.safeParse(input);
		if (!parsed.success) {
			await logRejection('GRANT_MISMATCH', 'grant.issue_rejected', '認証許可の発行入力が不正', {
				context: { reason: 'invalid_binding' },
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
			...bindingLogFields(grant),
			context: grantContext(grant),
		});
		if (!logged.persisted) {
			return { ok: false, errorCode: 'LOG_PERSIST_FAILED' };
		}

		purgeStale(issuedAtMs);
		records.set(grant.id, { grant, issuedAtMs, expiresAtMs });
		return { ok: true, grant: snapshot(grant) };
	};

	const reject = async (
		errorCode: ConsumeFailureCode,
		message: string,
		fields: {
			readonly binding?: GrantBinding;
			readonly grant?: AuthorizationGrant;
			readonly mismatches?: readonly GrantBindingField[];
			readonly reason?: string;
		},
	): Promise<ConsumeResult> => {
		await logRejection(errorCode, 'grant.consume_rejected', message, {
			binding: fields.binding,
			grant: fields.grant,
			context: {
				...(fields.mismatches === undefined ? {} : { mismatchedFields: fields.mismatches }),
				...(fields.reason === undefined ? {} : { reason: fields.reason }),
			},
		});
		return { ok: false, errorCode };
	};

	const consume = async (grantIdInput: unknown, input: unknown): Promise<ConsumeResult> => {
		// ここから消費済みへの更新までは await を挟まない（同時消費で1回だけ成功させるため）
		const grantId = UuidSchema.safeParse(grantIdInput);
		const parsed = GrantBindingSchema.safeParse(input);
		if (!grantId.success || !parsed.success) {
			return reject('GRANT_MISMATCH', '認証許可の消費入力が不正', { reason: 'invalid_input' });
		}
		const binding = parsed.data;
		const record = records.get(grantId.data);
		if (record === undefined) {
			// 未発行、Service Worker 再起動で失われた、または保持期間を過ぎた許可
			return reject('GRANT_MISMATCH', '認証許可が存在しない', {
				binding,
				reason: 'unknown_grant',
			});
		}
		const { grant } = record;
		const mismatches = findBindingMismatches(grant, binding);

		if (grant.consumedAt !== null) {
			// 同じ操作からの二重消費は GRANT_CONSUMED、別の文脈での再利用は GRANT_REPLAY_DETECTED
			return mismatches.length === 0
				? reject('GRANT_CONSUMED', '認証許可は消費済み', { binding, grant })
				: reject('GRANT_REPLAY_DETECTED', '消費済みの認証許可の再利用を検知した', {
						binding,
						grant,
						mismatches,
					});
		}
		if (mismatches.length > 0) {
			return reject('GRANT_MISMATCH', '認証許可と操作が一致しない', {
				binding,
				grant,
				mismatches,
			});
		}
		const currentMs = now();
		// 時刻が発行時より巻き戻った場合も期限を判定できないため拒否する（Fail Closed）
		if (currentMs >= record.expiresAtMs || currentMs < record.issuedAtMs) {
			return reject('GRANT_EXPIRED', '認証許可の有効期限が切れている', {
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
			...bindingLogFields(consumed),
			context: grantContext(consumed),
		});
		if (!logged.persisted) {
			// 消費ログを残せない場合は操作を許可しない。許可は消費済みのまま（AC-045）
			return { ok: false, errorCode: 'LOG_PERSIST_FAILED' };
		}
		return { ok: true, grant: snapshot(consumed) };
	};

	return { issue, consume };
};
