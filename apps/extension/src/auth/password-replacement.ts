import {
	type Argon2idCost,
	DEFAULT_ARGON2ID_COST,
	hashPassword,
} from '@/src/auth/password-hashing';
import { checkPassword, type PasswordRejectionReason } from '@/src/auth/password-policy';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { AuthCredential } from '@/src/schemas/auth-credential';
import type { DataStore } from '@/src/storage/data-store';

/**
 * 登録済みの削除専用パスワードを新しいパスワードに置き換える（要件 FR-011 代替認証、FR-017、FR-018）。
 *
 * 置き換えは保護を弱めうる操作のため、呼び出し側が次のどちらかを済ませてから呼ぶ。
 * - 追加認証で得た認証許可を設定変更ゲート（settings-change-gate.ts）で消費した（パスワードの変更）
 * - リカバリーコードを検証して再登録の許可を得た（recovery-code-manager.ts の redeem）
 *
 * - 新しいパスワードは Argon2id でハッシュ化し、平文は保存・記録しない
 * - 既存のパスワード認証情報の削除と新しい認証情報の保存は1つのトランザクションで行う
 * - 失敗は記録してから reject する（握りつぶさない）。入力が条件を満たさない場合は保存しない
 */

export const PASSWORD_REPLACE_EVENT = 'auth.password_replace';

const CREDENTIAL_TABLE = 'authCredentials';

export type PasswordReplaceResult =
	| { readonly status: 'REPLACED'; readonly credentialId: string }
	| { readonly status: 'REJECTED'; readonly reason: PasswordRejectionReason };

export type PasswordReplacer = {
	replace(password: unknown, trace?: TraceContext | null): Promise<PasswordReplaceResult>;
};

export type PasswordReplacerDependencies = {
	readonly dataStore: DataStore;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
	/** 暗号学的に安全な乱数。本番では `crypto.getRandomValues` を使う */
	readonly randomBytes: (length: number) => Uint8Array;
	readonly cost?: Argon2idCost;
};

type PasswordCredential = Extract<AuthCredential, { type: 'password' }>;

export const createPasswordReplacer = ({
	dataStore,
	logger,
	now,
	generateId,
	randomBytes,
	cost = DEFAULT_ARGON2ID_COST,
}: PasswordReplacerDependencies): PasswordReplacer => ({
	replace: async (password, trace) => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'AUTH',
			event: PASSWORD_REPLACE_EVENT,
			message: '削除専用パスワードの再登録を開始しました',
			operation: 'CHANGE_AUTH',
			parent: trace,
			context: { method: 'password' },
		});

		const checked = checkPassword(password);
		if (!checked.ok) {
			await span.end({
				level: 'WARN',
				result: 'FAILURE',
				message: '新しい削除専用パスワードが条件を満たさないため再登録しませんでした',
				errorCode: 'AUTH_FAILED',
				context: { method: 'password', reason: checked.reason },
			});
			return { status: 'REJECTED', reason: checked.reason };
		}

		const id = generateId();
		let replacedCount: number;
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
				createdAt: new Date(now()).toISOString(),
				lastUsedAt: null,
			};
			replacedCount = await dataStore.transaction(
				[CREDENTIAL_TABLE],
				async (tables) => {
					const existing = await tables.authCredentials.getByIndex('type', 'password');
					for (const record of existing) {
						await tables.authCredentials.delete(record.id);
					}
					await tables.authCredentials.put(credential);
					return existing.length;
				},
				span.context,
			);
		} catch (error) {
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: '削除専用パスワードの再登録に失敗しました',
				error,
				errorCode: 'STORAGE_WRITE_FAILED',
			});
			throw error;
		}

		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: '削除専用パスワードを再登録しました',
			context: { method: 'password', recordId: id, replacedCount },
		});
		return { status: 'REPLACED', credentialId: id };
	},
});
