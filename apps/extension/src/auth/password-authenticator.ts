import { AppError } from '@/src/errors/app-error';
import type { Logger, Span } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	type Argon2idCost,
	DEFAULT_ARGON2ID_COST,
	hashPassword,
	verifyPasswordHash,
} from '@/src/auth/password-hashing';
import { checkPassword, type PasswordRejectionReason } from '@/src/auth/password-policy';
import type { AuthCredential } from '@/src/schemas/auth-credential';
import type { DataStore } from '@/src/storage/data-store';

/**
 * 削除専用パスワードの登録と検証（要件 FR-011 代替認証、12.6、14.3）。
 *
 * - パスワードは Argon2id でハッシュ化し、個別ソルトとパラメータとともに AuthCredential に保存する。
 *   平文は保存せず、ログにも記録しない。
 * - 検証はハッシュを定数時間比較で照合する。保存データの不正・ストレージ障害は成功扱いにせず reject する（Fail Closed）。
 * - 登録・検証の開始と結果を共通 Logger に記録する。コンテキストにはパスワード・ハッシュ・ソルトを含めない。
 * - 失敗回数の制限は rate-limited-password-verifier.ts で行う（#42）。
 */

export const PASSWORD_AUTH_EVENTS = {
	register: 'auth.password_register',
	verify: 'auth.password_verify',
} as const;

const CREDENTIAL_TABLE = 'authCredentials';

export type PasswordRegisterResult =
	| { readonly status: 'REGISTERED'; readonly credentialId: string }
	| {
			readonly status: 'REJECTED';
			/** 既に登録済みの場合、上書きしない（変更は認証を伴う別の操作で行う） */
			readonly reason: PasswordRejectionReason | 'ALREADY_REGISTERED';
	  };

export type PasswordVerifyResult =
	| { readonly status: 'SUCCESS'; readonly credentialId: string }
	| {
			readonly status: 'FAILURE';
			readonly reason: 'MISMATCH' | 'NOT_REGISTERED' | PasswordRejectionReason;
	  };

export type PasswordAuthenticator = {
	/** パスワードを登録する。ハッシュ化・保存に失敗した場合は reject する */
	register(password: unknown, trace?: TraceContext | null): Promise<PasswordRegisterResult>;
	/**
	 * パスワードを検証する。照合結果だけを返し、認証許可の発行は行わない。
	 * ストレージ障害・保存データの不正の場合は reject する。呼び出し側は reject を認証失敗として扱う。
	 */
	verify(password: unknown, trace?: TraceContext | null): Promise<PasswordVerifyResult>;
};

export type PasswordAuthenticatorDependencies = {
	readonly dataStore: DataStore;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
	/** 暗号学的に安全な乱数。本番では `crypto.getRandomValues` を使う */
	readonly randomBytes: (length: number) => Uint8Array;
	/** 新規登録時の Argon2id パラメータ。最低基準を下回る値は拒否する */
	readonly cost?: Argon2idCost;
};

type PasswordCredential = Extract<AuthCredential, { type: 'password' }>;

const toTimestamp = (epochMs: number) => new Date(epochMs).toISOString();

/** 失敗を Span の終了ログに記録してから、例外をそのまま投げ直す */
const endWithError = async (span: Span, message: string, error: unknown): Promise<never> => {
	await span.end({
		level: 'ERROR',
		result: 'FAILURE',
		message,
		error,
		errorCode: 'AUTH_VERIFICATION_FAILED',
	});
	throw error;
};

export const createPasswordAuthenticator = ({
	dataStore,
	logger,
	now,
	generateId,
	randomBytes,
	cost = DEFAULT_ARGON2ID_COST,
}: PasswordAuthenticatorDependencies): PasswordAuthenticator => {
	const findPasswordCredential = async (
		trace: TraceContext,
	): Promise<PasswordCredential | undefined> => {
		const credentials = await dataStore.getByIndex(CREDENTIAL_TABLE, 'type', 'password', trace);
		if (credentials.length > 1) {
			throw new AppError('AUTH_VERIFICATION_FAILED', 'Multiple password credentials are stored');
		}
		const [credential] = credentials;
		if (credential !== undefined && credential.type !== 'password') {
			throw new AppError('AUTH_VERIFICATION_FAILED', 'Stored credential type mismatch');
		}
		return credential;
	};

	const register = async (
		password: unknown,
		trace?: TraceContext | null,
	): Promise<PasswordRegisterResult> => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'AUTH',
			event: PASSWORD_AUTH_EVENTS.register,
			message: '削除専用パスワードの登録を開始しました',
			operation: 'CHANGE_AUTH',
			parent: trace,
			context: { method: 'password' },
		});

		const checked = checkPassword(password);
		if (!checked.ok) {
			await span.end({
				level: 'WARN',
				result: 'FAILURE',
				message: '削除専用パスワードが条件を満たさないため登録しませんでした',
				errorCode: 'AUTH_FAILED',
				context: { method: 'password', reason: checked.reason },
			});
			return { status: 'REJECTED', reason: checked.reason };
		}

		const id = generateId();
		let registered: boolean;
		try {
			// IndexedDB のトランザクション内では Argon2id の計算を待てないため、先にハッシュ化する
			const hashed = await hashPassword(checked.normalized, randomBytes, cost);
			const credential: PasswordCredential = {
				id,
				type: 'password',
				credentialId: null,
				publicKey: null,
				rpId: null,
				passwordHash: hashed.passwordHash,
				hashParameters: hashed.hashParameters,
				createdAt: toTimestamp(now()),
				lastUsedAt: null,
			};
			registered = await dataStore.transaction(
				[CREDENTIAL_TABLE],
				async (tables) => {
					const existing = await tables.authCredentials.getByIndex('type', 'password');
					if (existing.length > 0) {
						return false;
					}
					await tables.authCredentials.put(credential);
					return true;
				},
				span.context,
			);
		} catch (error) {
			return endWithError(span, '削除専用パスワードの登録に失敗しました', error);
		}

		if (!registered) {
			await span.end({
				level: 'WARN',
				result: 'FAILURE',
				message: '削除専用パスワードは登録済みのため上書きしませんでした',
				errorCode: 'AUTH_FAILED',
				context: { method: 'password', reason: 'ALREADY_REGISTERED' },
			});
			return { status: 'REJECTED', reason: 'ALREADY_REGISTERED' };
		}

		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: '削除専用パスワードを登録しました',
			context: {
				method: 'password',
				recordId: id,
				memoryKiB: cost.memoryKiB,
				iterations: cost.iterations,
				parallelism: cost.parallelism,
			},
		});
		return { status: 'REGISTERED', credentialId: id };
	};

	const verify = async (
		password: unknown,
		trace?: TraceContext | null,
	): Promise<PasswordVerifyResult> => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'AUTH',
			event: PASSWORD_AUTH_EVENTS.verify,
			message: '削除専用パスワードによる認証を開始しました',
			parent: trace,
			context: { method: 'password' },
		});

		const fail = async (
			reason: Exclude<PasswordVerifyResult, { status: 'SUCCESS' }>['reason'],
			message: string,
		): Promise<PasswordVerifyResult> => {
			await span.end({
				level: 'WARN',
				result: 'FAILURE',
				message,
				errorCode: 'AUTH_FAILED',
				context: { method: 'password', reason },
			});
			return { status: 'FAILURE', reason };
		};

		const checked = checkPassword(password);
		if (!checked.ok) {
			// 登録時の条件を満たさない入力は照合しても一致しないため、ハッシュ計算を省略する
			return fail(checked.reason, '入力が条件を満たさないため認証に失敗しました');
		}

		let credential: PasswordCredential | undefined;
		let matched: boolean;
		try {
			credential = await findPasswordCredential(span.context);
			matched =
				credential === undefined ? false : await verifyPasswordHash(checked.normalized, credential);
			if (credential !== undefined && matched) {
				await dataStore.put(
					CREDENTIAL_TABLE,
					{ ...credential, lastUsedAt: toTimestamp(now()) },
					span.context,
				);
			}
		} catch (error) {
			return endWithError(span, '削除専用パスワードによる認証を完了できませんでした', error);
		}

		if (credential === undefined) {
			return fail('NOT_REGISTERED', '削除専用パスワードが登録されていないため認証に失敗しました');
		}
		if (!matched) {
			return fail('MISMATCH', 'パスワードが一致しないため認証に失敗しました');
		}
		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: '削除専用パスワードによる認証に成功しました',
			context: { method: 'password', recordId: credential.id },
		});
		return { status: 'SUCCESS', credentialId: credential.id };
	};

	return { register, verify };
};
