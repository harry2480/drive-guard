import type { PasswordAuthenticator } from '@/src/auth/password-authenticator';
import { checkPassword, type PasswordRejectionReason } from '@/src/auth/password-policy';
import type { PasswordReplacer } from '@/src/auth/password-replacement';
import type { RateLimitedPasswordVerifier } from '@/src/auth/rate-limited-password-verifier';
import type { IssuedRecoveryCodes, RecoveryCodeManager } from '@/src/auth/recovery-code-manager';
import type { AuthorizationManager } from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { SettingsChangeGate } from '@/src/operations/settings-change-gate';
import {
	SETTINGS_SCOPE_ACCOUNT_ID,
	type SettingsChangeKind,
	settingsScopeResourceId,
} from '@/src/protection/evaluate-settings-change';
import type { DataStore } from '@/src/storage/data-store';

/**
 * 認証設定画面（UI-008）とリカバリー画面（UI-009）の処理（要件 FR-011、FR-017、FR-018、AC-032〜035）。
 *
 * 画面はこの AuthSettingsService だけに依存し、テストではフェイクに差し替える。
 * パスワード・リカバリーコードは拡張機能ページ（信頼できる画面）でだけ受け取り、Content Script には渡さない。
 *
 * - 初回のパスワード登録は認証なしで行い、あわせて初期のリカバリーコードを発行する（FR-017）
 * - パスワードの変更とリカバリーコードの再発行は、現在のパスワードによる追加認証で認証許可を発行し、
 *   設定変更ゲート（#47）で CHANGE_AUTH の許可を消費できた場合だけ適用する（FR-018、AC-035）
 * - リカバリーコードによる再登録は、コードを使用済みにしてから新しいパスワードに置き換える（AC-032・AC-033）
 *
 * 入力が条件を満たさない・認証に失敗した場合は結果として返し、ストレージ障害などは reject する。
 * いずれの場合も変更は適用しない（Fail Closed）。
 */

export type AuthSettingsStatus = {
	readonly passwordRegistered: boolean;
	/** 未使用のリカバリーコードの件数 */
	readonly remainingRecoveryCodes: number;
};

export type AuthSettingsFailure =
	/** 新しいパスワードが条件（12〜128文字）を満たさない。何も変更していない */
	| {
			readonly ok: false;
			readonly kind: 'invalid_password';
			readonly reason: PasswordRejectionReason;
	  }
	/** パスワードが登録済みのため初回登録できない */
	| { readonly ok: false; readonly kind: 'already_registered' }
	/** パスワードが未登録のため、追加認証が必要な操作を行えない */
	| { readonly ok: false; readonly kind: 'not_registered' }
	/** 現在のパスワードが一致しない */
	| { readonly ok: false; readonly kind: 'auth_failed'; readonly errorCode: 'AUTH_FAILED' }
	/** 連続失敗による待機中（FR-016） */
	| {
			readonly ok: false;
			readonly kind: 'rate_limited';
			readonly errorCode: 'AUTH_RATE_LIMITED';
			readonly retryAfterMs: number;
	  }
	/** 認証許可・リカバリーコードの検証などで拒否された */
	| { readonly ok: false; readonly kind: 'rejected'; readonly errorCode: ErrorCode };

export type AuthSettingsResult<T extends object = object> =
	({ readonly ok: true } & T) | AuthSettingsFailure;

export type AuthSettingsService = {
	getStatus(): Promise<AuthSettingsStatus>;
	/** 初回のパスワード登録。成功した場合は初期のリカバリーコード（表示用の平文）を返す */
	registerPassword(input: {
		readonly newPassword: string;
	}): Promise<AuthSettingsResult<{ readonly recoveryCodes: IssuedRecoveryCodes }>>;
	/** 現在のパスワードで追加認証してから、新しいパスワードに変更する */
	changePassword(input: {
		readonly currentPassword: string;
		readonly newPassword: string;
	}): Promise<AuthSettingsResult>;
	/** 現在のパスワードで追加認証してから、リカバリーコードを再発行する */
	reissueRecoveryCodes(input: {
		readonly currentPassword: string;
	}): Promise<AuthSettingsResult<{ readonly recoveryCodes: IssuedRecoveryCodes }>>;
	/** リカバリーコードを使い、削除専用パスワードを再登録する */
	reenrollWithRecoveryCode(input: {
		readonly recoveryCode: string;
		readonly newPassword: string;
	}): Promise<AuthSettingsResult<{ readonly remainingRecoveryCodes: number }>>;
};

export type AuthSettingsServiceDependencies = {
	readonly dataStore: Pick<DataStore, 'getByIndex'>;
	readonly authenticator: Pick<PasswordAuthenticator, 'register'>;
	readonly verifier: RateLimitedPasswordVerifier;
	readonly replacer: PasswordReplacer;
	readonly recoveryCodes: RecoveryCodeManager;
	readonly authorizationManager: Pick<AuthorizationManager, 'issue'>;
	readonly gate: SettingsChangeGate;
	readonly logger: Pick<Logger, 'startTrace'>;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
	/** 認証許可を紐付ける画面の識別子。ページを開くたびに生成する */
	readonly documentId: string;
};

/** 拡張機能ページはタブ上の Drive 操作ではないため、タブ ID の代わりに固定値を使う */
const SETTINGS_TAB_ID = 0;
/** 認証設定は保護ルールのリビジョンに依存しない */
const SETTINGS_POLICY_REVISION = 0;

type AuthSettingsChangeKind = Extract<
	SettingsChangeKind,
	'CHANGE_AUTH_METHOD' | 'REISSUE_RECOVERY_CODES'
>;

const invalidPassword = (reason: PasswordRejectionReason): AuthSettingsFailure => ({
	ok: false,
	kind: 'invalid_password',
	reason,
});

export const createAuthSettingsService = (
	deps: AuthSettingsServiceDependencies,
): AuthSettingsService => {
	const {
		dataStore,
		authenticator,
		verifier,
		replacer,
		recoveryCodes,
		authorizationManager,
		gate,
		logger,
		generateId,
		documentId,
	} = deps;

	const isPasswordRegistered = async (trace: TraceContext) =>
		(await dataStore.getByIndex('authCredentials', 'type', 'password', trace)).length > 0;

	/**
	 * 現在のパスワードで追加認証し、設定変更ゲートで認証許可を消費できた場合だけ applyChange を呼ぶ。
	 * 認証許可は CHANGE_AUTH・`extension-settings`・`settings:<変更の種類>` の範囲に紐付ける。
	 */
	const applyWithAuthentication = async <T>(
		kind: AuthSettingsChangeKind,
		currentPassword: string,
		applyChange: (trace: TraceContext) => Promise<T>,
		trace: TraceContext,
	): Promise<{ readonly ok: true; readonly value: T } | AuthSettingsFailure> => {
		const verified = await verifier.verify(currentPassword, trace);
		if (verified.status === 'RATE_LIMITED') {
			return {
				ok: false,
				kind: 'rate_limited',
				errorCode: verified.errorCode,
				retryAfterMs: verified.retryAfterMs,
			};
		}
		if (verified.status === 'FAILURE') {
			return verified.reason === 'NOT_REGISTERED'
				? { ok: false, kind: 'not_registered' }
				: { ok: false, kind: 'auth_failed', errorCode: 'AUTH_FAILED' };
		}

		const scopeId = settingsScopeResourceId(kind);
		const binding: GrantBinding = {
			accountId: SETTINGS_SCOPE_ACCOUNT_ID,
			resourceIds: [scopeId],
			operation: 'CHANGE_AUTH',
			tabId: SETTINGS_TAB_ID,
			documentId,
			operationId: generateId(),
			targetSnapshotHash: scopeId,
			policyRevision: SETTINGS_POLICY_REVISION,
		};
		const issued = await authorizationManager.issue(binding);
		if (!issued.ok) {
			return { ok: false, kind: 'rejected', errorCode: issued.errorCode };
		}
		const applied = await gate.apply(
			{ kind },
			{ grantId: issued.grant.id, binding },
			applyChange,
			trace,
		);
		if (applied.status === 'applied') {
			return { ok: true, value: applied.value };
		}
		// 認証許可を渡しているため auth_required にはならない。なった場合も適用していないので拒否として扱う
		return {
			ok: false,
			kind: 'rejected',
			errorCode: applied.status === 'rejected' ? applied.errorCode : 'GRANT_MISMATCH',
		};
	};

	/** 置き換えの入力不正は事前に検証しているため、ここで拒否された場合は異常として reject する */
	const replacePassword = async (newPassword: string, trace: TraceContext) => {
		const replaced = await replacer.replace(newPassword, trace);
		if (replaced.status !== 'REPLACED') {
			throw new AppError('AUTH_VERIFICATION_FAILED', 'Password replacement was rejected');
		}
		return replaced;
	};

	return {
		getStatus: async () => {
			const trace = logger.startTrace();
			const [passwordRegistered, remainingRecoveryCodes] = await Promise.all([
				isPasswordRegistered(trace),
				recoveryCodes.countRemaining(trace),
			]);
			return { passwordRegistered, remainingRecoveryCodes };
		},

		registerPassword: async ({ newPassword }) => {
			const trace = logger.startTrace();
			const registered = await authenticator.register(newPassword, trace);
			if (registered.status === 'REJECTED') {
				return registered.reason === 'ALREADY_REGISTERED'
					? { ok: false, kind: 'already_registered' }
					: invalidPassword(registered.reason);
			}
			const issued = await recoveryCodes.issue({ kind: 'initial', trace });
			return { ok: true, recoveryCodes: issued };
		},

		changePassword: async ({ currentPassword, newPassword }) => {
			// 新しいパスワードが条件を満たさない場合は、認証許可を発行・消費する前に止める
			const checked = checkPassword(newPassword);
			if (!checked.ok) return invalidPassword(checked.reason);
			const trace = logger.startTrace();
			const result = await applyWithAuthentication(
				'CHANGE_AUTH_METHOD',
				currentPassword,
				(changeTrace) => replacePassword(newPassword, changeTrace),
				trace,
			);
			return result.ok ? { ok: true } : result;
		},

		reissueRecoveryCodes: async ({ currentPassword }) => {
			const trace = logger.startTrace();
			const result = await applyWithAuthentication(
				'REISSUE_RECOVERY_CODES',
				currentPassword,
				(changeTrace) => recoveryCodes.issue({ kind: 'reissue', trace: changeTrace }),
				trace,
			);
			return result.ok ? { ok: true, recoveryCodes: result.value } : result;
		},

		reenrollWithRecoveryCode: async ({ recoveryCode, newPassword }) => {
			// コードを使用済みにする前に新しいパスワードを検証し、入力ミスでコードを失わないようにする
			const checked = checkPassword(newPassword);
			if (!checked.ok) return invalidPassword(checked.reason);
			const trace = logger.startTrace();
			let remainingRecoveryCodes: number;
			try {
				const permit = await recoveryCodes.redeem({
					code: recoveryCode,
					purpose: 'credential-reenrollment',
					trace,
				});
				remainingRecoveryCodes = permit.remainingCount;
			} catch (error) {
				// コードの不一致・使用済みは利用者の入力による失敗として返す。それ以外は reject する
				if (
					error instanceof AppError &&
					(error.code === 'RECOVERY_CODE_INVALID' || error.code === 'RECOVERY_CODE_CONSUMED')
				) {
					return { ok: false, kind: 'rejected', errorCode: error.code };
				}
				throw error;
			}
			await replacePassword(newPassword, trace);
			return { ok: true, remainingRecoveryCodes };
		},
	};
};
