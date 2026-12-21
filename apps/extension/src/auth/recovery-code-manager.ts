import { z } from 'zod';
import {
	type GetRandomValues,
	generateRecoveryCode,
	hashesEqual,
	hashRecoveryCode,
	normalizeRecoveryCode,
	RECOVERY_CODE_COUNT,
} from '@/src/auth/recovery-code-format';
import { AppError } from '@/src/errors/app-error';
import type { Logger, Span } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { RecoveryCode } from '@/src/schemas/recovery-code';
import type { DataStore } from '@/src/storage/data-store';

/**
 * リカバリーコードの発行・検証・再発行（要件 FR-017、12.7、AC-032・AC-033）。
 *
 * - 発行時だけ平文のコードを返し、保存するのはハッシュのみ
 * - 検証に成功したコードは同じトランザクション内で使用済みにし、再利用を拒否する
 * - 検証結果は「認証方式の再登録」にだけ使える。削除許可（認証許可）の発行には使えない
 * - 再発行時は既存の未使用コードをすべて無効化（削除）する。使用済みコードは再利用の検知のため残す
 * - 復旧結果はログに記録するが、コード自体とハッシュは記録しない
 *
 * 再発行に必要な追加認証（要件 FR-018）は呼び出し側の責務とする。
 */

/** リカバリーコードを使える用途。認証方式の再登録のみ（要件 FR-017） */
export const RecoveryPurposeSchema = z.literal('credential-reenrollment');
export type RecoveryPurpose = z.infer<typeof RecoveryPurposeSchema>;

/** 発行の種別。初期設定時の発行か、再発行か */
export type RecoveryIssueKind = 'initial' | 'reissue';

/** ログイベント名 */
export const RECOVERY_EVENTS = {
	issue: 'recovery.codes_issue',
	redeem: 'recovery.code_redeem',
} as const;

export type IssuedRecoveryCodes = {
	/** 表示用の平文コード。呼び出し側は表示後に保持しない */
	readonly codes: readonly string[];
	readonly issuedAt: string;
	/** 無効化した未使用コードの件数 */
	readonly invalidatedCount: number;
};

/**
 * リカバリーコードの検証に成功したことを表す。認証方式の再登録にだけ使える。
 * 削除操作の認証許可（AuthorizationGrant）とは別の型で、相互に変換する手段は提供しない。
 */
export type RecoveryReenrollmentPermit = {
	readonly purpose: RecoveryPurpose;
	readonly redeemedAt: string;
	/** 残りの未使用コード数 */
	readonly remainingCount: number;
};

export type RecoveryCodeManager = {
	/** コードを10個発行する。既存の未使用コードはすべて無効化する */
	issue(input: {
		readonly kind: RecoveryIssueKind;
		readonly trace?: TraceContext | null;
	}): Promise<IssuedRecoveryCodes>;
	/**
	 * コードを検証し、使用済みにする。
	 * 用途が認証方式の再登録以外の場合は、コードを消費せずに拒否する。
	 * 不正なコードは RECOVERY_CODE_INVALID、使用済みのコードは RECOVERY_CODE_CONSUMED で reject する。
	 */
	redeem(input: {
		readonly code: unknown;
		readonly purpose: unknown;
		readonly trace?: TraceContext | null;
	}): Promise<RecoveryReenrollmentPermit>;
	/** 未使用コードの件数を返す */
	countRemaining(trace?: TraceContext | null): Promise<number>;
};

export type RecoveryCodeManagerDependencies = {
	readonly dataStore: DataStore;
	readonly logger: Logger;
	/** 本番では `(array) => crypto.getRandomValues(array)` */
	readonly getRandomValues: GetRandomValues;
	/** 本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
};

/** 重複したコードを生成し続けた場合の上限。正常な乱数源では到達しない */
const MAX_GENERATION_ATTEMPTS = RECOVERY_CODE_COUNT * 10;

type RedeemOutcome =
	| { readonly status: 'redeemed'; readonly remainingCount: number }
	| { readonly status: 'invalid' }
	| { readonly status: 'consumed' };

const isUnused = (record: RecoveryCode) => record.consumedAt === null;

export const createRecoveryCodeManager = (
	deps: RecoveryCodeManagerDependencies,
): RecoveryCodeManager => {
	const { dataStore, logger, getRandomValues, generateId, now } = deps;

	const generateUniqueCodes = (): string[] => {
		const codes = new Set<string>();
		for (let attempt = 0; codes.size < RECOVERY_CODE_COUNT; attempt += 1) {
			if (attempt >= MAX_GENERATION_ATTEMPTS) {
				throw new AppError('UNKNOWN_ERROR', 'Failed to generate unique recovery codes');
			}
			codes.add(generateRecoveryCode(getRandomValues));
		}
		return [...codes];
	};

	/** 失敗をログに記録してから reject する（握りつぶさない） */
	const fail = async (span: Span, error: AppError, message: string): Promise<never> => {
		await span.end({ level: 'WARN', result: 'FAILURE', message, error });
		throw error;
	};

	const issue: RecoveryCodeManager['issue'] = async ({ kind, trace }) => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'RECOVERY',
			event: RECOVERY_EVENTS.issue,
			message: 'リカバリーコードの発行を開始しました',
			parent: trace,
			context: { kind },
		});
		let codes: string[];
		let issuedAt: string;
		let invalidatedCount: number;
		try {
			codes = generateUniqueCodes();
			const hashes = await Promise.all(
				codes.map((code) => {
					const normalized = normalizeRecoveryCode(code);
					if (normalized === null) {
						throw new AppError('UNKNOWN_ERROR', 'Generated recovery code is malformed');
					}
					return hashRecoveryCode(normalized);
				}),
			);
			issuedAt = new Date(now()).toISOString();
			const records: RecoveryCode[] = hashes.map((codeHash) => ({
				id: generateId(),
				codeHash,
				createdAt: issuedAt,
				consumedAt: null,
			}));
			invalidatedCount = await dataStore.transaction(
				['recoveryCodes'],
				async ({ recoveryCodes }) => {
					const unused = (await recoveryCodes.getAll()).filter(isUnused);
					for (const record of unused) {
						await recoveryCodes.delete(record.id);
					}
					await recoveryCodes.bulkPut(records);
					return unused.length;
				},
				span.context,
			);
		} catch (error) {
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: 'リカバリーコードの発行に失敗しました',
				error,
				errorCode: 'STORAGE_WRITE_FAILED',
			});
			throw error;
		}
		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: 'リカバリーコードを発行しました',
			context: { kind, issuedCount: codes.length, invalidatedCount },
		});
		return { codes, issuedAt, invalidatedCount };
	};

	const redeem: RecoveryCodeManager['redeem'] = async ({ code, purpose, trace }) => {
		const parsedPurpose = RecoveryPurposeSchema.safeParse(purpose);
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'RECOVERY',
			event: RECOVERY_EVENTS.redeem,
			message: 'リカバリーコードによる復旧を開始しました',
			parent: trace,
			context: { purpose: parsedPurpose.success ? parsedPurpose.data : 'unsupported' },
		});
		if (!parsedPurpose.success) {
			return fail(
				span,
				new AppError(
					'RECOVERY_CODE_INVALID',
					'Recovery codes can only be used for credential re-enrollment',
				),
				'リカバリーコードは認証方式の再登録以外に使用できません',
			);
		}
		const normalized = typeof code === 'string' ? normalizeRecoveryCode(code) : null;
		if (normalized === null) {
			return fail(
				span,
				new AppError('RECOVERY_CODE_INVALID', 'Malformed recovery code'),
				'リカバリーコードの形式が不正です',
			);
		}

		let outcome: RedeemOutcome;
		let redeemedAt: string;
		try {
			// ハッシュ計算は IndexedDB 以外の非同期処理のため、トランザクションの外で行う
			const codeHash = await hashRecoveryCode(normalized);
			redeemedAt = new Date(now()).toISOString();
			outcome = await dataStore.transaction(
				['recoveryCodes'],
				async ({ recoveryCodes }): Promise<RedeemOutcome> => {
					const records = await recoveryCodes.getAll();
					const matched = records.find((record) => hashesEqual(record.codeHash, codeHash));
					if (matched === undefined) return { status: 'invalid' };
					if (!isUnused(matched)) return { status: 'consumed' };
					await recoveryCodes.put({ ...matched, consumedAt: redeemedAt });
					const remainingCount = records.filter(
						(record) => record.id !== matched.id && isUnused(record),
					).length;
					return { status: 'redeemed', remainingCount };
				},
				span.context,
			);
		} catch (error) {
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: 'リカバリーコードの検証に失敗しました',
				error,
				errorCode: 'STORAGE_READ_FAILED',
			});
			throw error;
		}

		if (outcome.status === 'invalid') {
			return fail(
				span,
				new AppError('RECOVERY_CODE_INVALID', 'Recovery code does not match'),
				'リカバリーコードが一致しません',
			);
		}
		if (outcome.status === 'consumed') {
			return fail(
				span,
				new AppError('RECOVERY_CODE_CONSUMED', 'Recovery code has already been used'),
				'使用済みのリカバリーコードです',
			);
		}
		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: 'リカバリーコードによる復旧に成功しました',
			context: { purpose: parsedPurpose.data, remainingCount: outcome.remainingCount },
		});
		return {
			purpose: parsedPurpose.data,
			redeemedAt,
			remainingCount: outcome.remainingCount,
		};
	};

	const countRemaining: RecoveryCodeManager['countRemaining'] = async (trace) =>
		(await dataStore.getAll('recoveryCodes', trace)).filter(isUnused).length;

	return { issue, redeem, countRemaining };
};
