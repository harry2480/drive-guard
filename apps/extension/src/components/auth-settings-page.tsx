import { AuthSettingsFeedback } from '@/src/components/auth-settings-feedback';
import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { PasswordField } from '@/src/components/password-field';
import { RecoveryCodesDisplay } from '@/src/components/recovery-codes-display';
import { StatusBadge } from '@/src/components/status-badge';
import { useAuthSettingsAction } from '@/src/components/use-auth-settings-action';
import type { Logger } from '@/src/logging/logger';
import type {
	AuthSettingsService,
	AuthSettingsStatus,
} from '@/src/operations/auth-settings-service';
import { type FormEvent, useState } from 'react';

type AuthSettingsPageProps = {
	service: Pick<AuthSettingsService, 'registerPassword' | 'changePassword'>;
	status: AuthSettingsStatus;
	/** 登録状態が変わったときに呼ぶ（状態の再読み込み） */
	onChanged: () => void;
	logger: Pick<Logger, 'log'>;
};

/**
 * 認証設定画面（UI-008、要件 FR-011・FR-018、AC-035）。
 *
 * - 削除専用パスワードが未登録なら登録し、初期のリカバリーコードを一度だけ表示する
 * - 登録済みなら、現在のパスワードによる追加認証を経てから新しいパスワードに変更する
 * - パスキー（WebAuthn）は保留中のため、登録できないことを表示するだけにとどめる
 */
export function AuthSettingsPage({ service, status, onChanged, logger }: AuthSettingsPageProps) {
	const { t } = useI18n();
	const { pending, feedback, setFeedback, run } = useAuthSettingsAction(logger);
	const [currentPassword, setCurrentPassword] = useState('');
	const [newPassword, setNewPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');
	const [issuedCodes, setIssuedCodes] = useState<readonly string[] | null>(null);

	const clearInputs = () => {
		setCurrentPassword('');
		setNewPassword('');
		setConfirmPassword('');
	};

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (newPassword !== confirmPassword) {
			setFeedback({ kind: 'confirm_mismatch' });
			return;
		}
		if (!status.passwordRegistered) {
			const result = await run('auth_settings.register_failed', () =>
				service.registerPassword({ newPassword }),
			);
			if (result === undefined) return;
			if (!result.ok) {
				setFeedback({ kind: 'failure', failure: result });
				return;
			}
			clearInputs();
			setIssuedCodes(result.recoveryCodes.codes);
			setFeedback({ kind: 'success', messageKey: 'authSettings.register.done' });
			onChanged();
			return;
		}
		const result = await run('auth_settings.change_failed', () =>
			service.changePassword({ currentPassword, newPassword }),
		);
		if (result === undefined) return;
		if (!result.ok) {
			setFeedback({ kind: 'failure', failure: result });
			// 認証に失敗した場合は現在のパスワードだけを入力し直してもらう
			setCurrentPassword('');
			return;
		}
		clearInputs();
		setFeedback({ kind: 'success', messageKey: 'authSettings.change.done' });
		onChanged();
	};

	const registered = status.passwordRegistered;

	return (
		<section aria-labelledby="auth-settings-title" className="mt-6 flex flex-col gap-4">
			<div>
				<h2 id="auth-settings-title" className="font-bold">
					{t('authSettings.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('authSettings.description')}</p>
			</div>

			<dl className="flex flex-col gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<dt className="font-medium">{t('authSettings.password.label')}</dt>
					<dd>
						<StatusBadge
							tone={registered ? 'success' : 'warning'}
							label={t(registered ? 'authSettings.registered' : 'authSettings.notRegisteredBadge')}
						/>
					</dd>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<dt className="font-medium">{t('authSettings.passkey.label')}</dt>
					<dd className="flex flex-wrap items-center gap-2">
						<StatusBadge tone="info" label={t('authSettings.passkey.unavailable')} />
						<Button variant="secondary" disabled>
							{t('authSettings.passkey.register')}
						</Button>
					</dd>
				</div>
			</dl>
			<p className="text-xs text-gray-600 dark:text-gray-400">
				{t('authSettings.passkey.description')}
			</p>

			{issuedCodes !== null ? (
				<RecoveryCodesDisplay codes={issuedCodes} onDone={() => setIssuedCodes(null)} />
			) : (
				<form
					aria-labelledby="auth-settings-form-title"
					className="flex flex-col gap-3"
					onSubmit={(event) => void submit(event)}
				>
					<h3 id="auth-settings-form-title" className="font-bold">
						{t(registered ? 'authSettings.change.title' : 'authSettings.register.title')}
					</h3>
					<p className="text-gray-600 dark:text-gray-400">
						{t(
							registered ? 'authSettings.change.description' : 'authSettings.register.description',
						)}
					</p>
					{registered && (
						<PasswordField
							label={t('authSettings.currentPassword')}
							description={t('authSettings.currentPasswordDescription')}
							value={currentPassword}
							onChange={setCurrentPassword}
							autoComplete="current-password"
							disabled={pending}
						/>
					)}
					<PasswordField
						label={t('authSettings.newPassword')}
						description={t('authSettings.newPasswordDescription')}
						value={newPassword}
						onChange={setNewPassword}
						autoComplete="new-password"
						disabled={pending}
					/>
					<PasswordField
						label={t('authSettings.confirmPassword')}
						value={confirmPassword}
						onChange={setConfirmPassword}
						autoComplete="new-password"
						disabled={pending}
					/>
					<div>
						<Button type="submit" disabled={pending}>
							{t(registered ? 'authSettings.change.submit' : 'authSettings.register.submit')}
						</Button>
					</div>
				</form>
			)}

			<div aria-live="polite">
				{pending && <p role="status">{t('authSettings.processing')}</p>}
				<AuthSettingsFeedback feedback={feedback} />
			</div>
		</section>
	);
}
