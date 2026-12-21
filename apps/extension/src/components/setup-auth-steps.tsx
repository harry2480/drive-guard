import { AuthSettingsFeedback } from '@/src/components/auth-settings-feedback';
import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { PasswordField } from '@/src/components/password-field';
import { RecoveryCodesDisplay } from '@/src/components/recovery-codes-display';
import { StatusBadge } from '@/src/components/status-badge';
import { useAuthSettingsAction } from '@/src/components/use-auth-settings-action';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import type { AuthSettingsService } from '@/src/operations/auth-settings-service';
import { type FormEvent, useEffect, useState } from 'react';

type StatusLoad =
	| { readonly status: 'loading' }
	| { readonly status: 'ready'; readonly passwordRegistered: boolean }
	| { readonly status: 'failed' };

type SetupAuthMethodStepProps = {
	service: Pick<AuthSettingsService, 'getStatus' | 'registerPassword'>;
	logger: Pick<Logger, 'log'>;
	pending: boolean;
	/** 登録と同時に発行された初期のリカバリーコード（表示用の平文）を渡す */
	onCodesIssued: (codes: readonly string[]) => void;
	onNext: () => void;
};

/**
 * 工程4: 認証方式の登録（要件 FR-001、FR-011）。
 * 主認証は削除専用パスワードとし、パスキー（WebAuthn）は保留中のため登録できないことを表示するだけにとどめる。
 * 登録処理は認証設定（#56）の AuthSettingsService を使い、初期のリカバリーコードも同時に発行される。
 */
export function SetupAuthMethodStep({
	service,
	logger,
	pending,
	onCodesIssued,
	onNext,
}: SetupAuthMethodStepProps) {
	const { t } = useI18n();
	const action = useAuthSettingsAction(logger);
	const [load, setLoad] = useState<StatusLoad>({ status: 'loading' });
	const [version, setVersion] = useState(0);
	const [newPassword, setNewPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');

	useEffect(() => {
		let active = true;
		service.getStatus().then(
			(status) => {
				if (active) setLoad({ status: 'ready', passwordRegistered: status.passwordRegistered });
			},
			(error: unknown) => {
				if (active) setLoad({ status: 'failed' });
				logger
					.log({
						level: 'WARN',
						category: 'AUTH',
						event: 'setup.auth_status_load_failed',
						message: '初期セットアップで認証設定の状態を読み込めませんでした',
						result: 'FAILURE',
						error,
						errorCode: normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' }).code,
					})
					.catch((logError: unknown) => {
						console.error('[LOG_PERSIST_FAILED] 認証設定の読み込み失敗を記録できませんでした', {
							logError,
						});
					});
			},
		);
		return () => {
			active = false;
		};
	}, [service, logger, version]);

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (newPassword !== confirmPassword) {
			action.setFeedback({ kind: 'confirm_mismatch' });
			return;
		}
		const result = await action.run('setup.register_failed', () =>
			service.registerPassword({ newPassword }),
		);
		if (result === undefined) return;
		if (!result.ok) {
			action.setFeedback({ kind: 'failure', failure: result });
			return;
		}
		setNewPassword('');
		setConfirmPassword('');
		onCodesIssued(result.recoveryCodes.codes);
		onNext();
	};

	const busy = pending || action.pending;

	return (
		<div className="flex flex-col gap-3">
			<p>{t('setup.auth.description')}</p>
			<dl className="flex flex-col gap-2">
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

			{load.status === 'loading' && <p role="status">{t('setup.auth.loading')}</p>}
			{load.status === 'failed' && (
				<div className="flex flex-col gap-2">
					<p>{t('setup.auth.loadFailed')}</p>
					<div>
						<Button
							variant="secondary"
							onClick={() => {
								setLoad({ status: 'loading' });
								setVersion((current) => current + 1);
							}}
						>
							{t('setup.retry')}
						</Button>
					</div>
				</div>
			)}
			{load.status === 'ready' && load.passwordRegistered && (
				<div className="flex flex-col gap-2">
					<p className="flex items-center gap-1 font-medium">
						<span aria-hidden="true">✓</span>
						{t('setup.auth.registered')}
					</p>
					<div>
						<Button onClick={onNext} disabled={busy}>
							{t('setup.next')}
						</Button>
					</div>
				</div>
			)}
			{load.status === 'ready' && !load.passwordRegistered && (
				<form
					aria-label={t('authSettings.register.title')}
					className="flex flex-col gap-3"
					onSubmit={(event) => void submit(event)}
				>
					<PasswordField
						label={t('authSettings.newPassword')}
						description={t('authSettings.newPasswordDescription')}
						value={newPassword}
						onChange={setNewPassword}
						autoComplete="new-password"
						disabled={busy}
					/>
					<PasswordField
						label={t('authSettings.confirmPassword')}
						value={confirmPassword}
						onChange={setConfirmPassword}
						autoComplete="new-password"
						disabled={busy}
					/>
					<div>
						<Button type="submit" disabled={busy}>
							{t('setup.auth.submit')}
						</Button>
					</div>
				</form>
			)}
			<div aria-live="polite">
				{action.pending && <p role="status">{t('setup.processing')}</p>}
				<AuthSettingsFeedback feedback={action.feedback} />
			</div>
		</div>
	);
}

type SetupRecoveryCodesStepProps = {
	service: Pick<AuthSettingsService, 'reissueRecoveryCodes'>;
	logger: Pick<Logger, 'log'>;
	pending: boolean;
	/** この画面で発行したばかりのコード。再開した場合など、表示できるコードがなければ null */
	codes: readonly string[] | null;
	onCodesIssued: (codes: readonly string[]) => void;
	/** 利用者が控えたことを確認した。表示していたコードは呼び出し側で破棄する */
	onNext: () => void;
};

/**
 * 工程5: リカバリーコードの発行（要件 FR-001、FR-017）。
 * 発行したコードを一度だけ表示する。再開時など表示できるコードがない場合は、
 * 控え済みとして進むか、現在のパスワードで追加認証して再発行する（FR-018）。
 */
export function SetupRecoveryCodesStep({
	service,
	logger,
	pending,
	codes,
	onCodesIssued,
	onNext,
}: SetupRecoveryCodesStepProps) {
	const { t } = useI18n();
	const action = useAuthSettingsAction(logger);
	const [currentPassword, setCurrentPassword] = useState('');

	const reissue = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const result = await action.run('setup.reissue_failed', () =>
			service.reissueRecoveryCodes({ currentPassword }),
		);
		setCurrentPassword('');
		if (result === undefined) return;
		if (!result.ok) {
			action.setFeedback({ kind: 'failure', failure: result });
			return;
		}
		onCodesIssued(result.recoveryCodes.codes);
	};

	const busy = pending || action.pending;

	return (
		<div className="flex flex-col gap-3">
			<p>{t('setup.recovery.description')}</p>
			{codes !== null ? (
				<RecoveryCodesDisplay codes={codes} onDone={onNext} />
			) : (
				<>
					<p>{t('setup.recovery.notShown')}</p>
					<div>
						<Button onClick={onNext} disabled={busy}>
							{t('setup.recovery.alreadySaved')}
						</Button>
					</div>
					<form
						aria-label={t('recovery.reissue.title')}
						className="flex flex-col gap-3"
						onSubmit={(event) => void reissue(event)}
					>
						<h3 className="font-bold">{t('recovery.reissue.title')}</h3>
						<PasswordField
							label={t('authSettings.currentPassword')}
							description={t('authSettings.currentPasswordDescription')}
							value={currentPassword}
							onChange={setCurrentPassword}
							autoComplete="current-password"
							disabled={busy}
						/>
						<div>
							<Button type="submit" variant="secondary" disabled={busy}>
								{t('recovery.reissue.submit')}
							</Button>
						</div>
					</form>
				</>
			)}
			<div aria-live="polite">
				{action.pending && <p role="status">{t('setup.processing')}</p>}
				<AuthSettingsFeedback feedback={action.feedback} />
			</div>
		</div>
	);
}
