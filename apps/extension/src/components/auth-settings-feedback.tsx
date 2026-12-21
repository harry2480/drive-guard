import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@/src/auth/password-policy';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { MessageKey, MessageParams } from '@/src/i18n/messages';
import type { AuthSettingsFailure } from '@/src/operations/auth-settings-service';

/** 認証設定・リカバリー画面の操作結果 */
export type AuthSettingsFeedbackState =
	| { readonly kind: 'success'; readonly messageKey: MessageKey; readonly params?: MessageParams }
	/** 新しいパスワードと確認用の入力が一致しない（サービスを呼ばずに止めた） */
	| { readonly kind: 'confirm_mismatch' }
	| { readonly kind: 'failure'; readonly failure: AuthSettingsFailure }
	/** ストレージ障害など、想定外の失敗 */
	| { readonly kind: 'unexpected'; readonly code: ErrorCode };

const INPUT_ERROR_CLASS =
	'flex items-center gap-1 rounded border border-red-700 bg-red-50 p-2 text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100';

function InputError({ message }: { message: string }) {
	return (
		<p role="alert" className={INPUT_ERROR_CLASS}>
			<span aria-hidden="true">✕</span>
			{message}
		</p>
	);
}

const REJECTED_DETAIL_KEYS: Partial<Record<ErrorCode, MessageKey>> = {
	RECOVERY_CODE_INVALID: 'recovery.reenroll.codeInvalid',
	RECOVERY_CODE_CONSUMED: 'recovery.reenroll.codeConsumed',
};

/**
 * 操作結果を表示する。入力の誤りは理由と直し方を、認証・保存の失敗はエラーコード付きで示す（要件 13.5）。
 * 失敗時は変更を適用していないことを伝える。
 */
export function AuthSettingsFeedback({ feedback }: { feedback: AuthSettingsFeedbackState | null }) {
	const { t } = useI18n();
	if (feedback === null) return null;

	switch (feedback.kind) {
		case 'success':
			return (
				<p role="status" className="flex items-center gap-1 font-medium">
					<span aria-hidden="true">✓</span>
					{t(feedback.messageKey, feedback.params)}
				</p>
			);
		case 'confirm_mismatch':
			return <InputError message={t('authSettings.password.confirmMismatch')} />;
		case 'unexpected':
			return <ErrorNotice code={feedback.code} detail={t('authSettings.unexpected')} />;
		case 'failure':
			break;
	}

	const { failure } = feedback;
	switch (failure.kind) {
		case 'invalid_password':
			return (
				<InputError
					message={t(
						failure.reason === 'TOO_SHORT'
							? 'authSettings.password.tooShort'
							: failure.reason === 'TOO_LONG'
								? 'authSettings.password.tooLong'
								: 'authSettings.password.invalid',
						{ min: MIN_PASSWORD_LENGTH, max: MAX_PASSWORD_LENGTH },
					)}
				/>
			);
		case 'already_registered':
			return <InputError message={t('authSettings.alreadyRegistered')} />;
		case 'not_registered':
			return <ErrorNotice code="AUTH_FAILED" detail={t('authSettings.notRegistered')} />;
		case 'auth_failed':
			return (
				<ErrorNotice code={failure.errorCode} detail={t('authSettings.currentPasswordMismatch')} />
			);
		case 'rate_limited':
			return (
				<ErrorNotice
					code={failure.errorCode}
					detail={t('authSettings.rateLimited', {
						seconds: Math.max(1, Math.ceil(failure.retryAfterMs / 1000)),
					})}
				/>
			);
		case 'rejected':
			return (
				<ErrorNotice
					code={failure.errorCode}
					detail={t(REJECTED_DETAIL_KEYS[failure.errorCode] ?? 'authSettings.rejected')}
				/>
			);
	}
}
