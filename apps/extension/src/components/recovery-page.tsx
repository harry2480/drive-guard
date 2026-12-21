import { AuthSettingsFeedback } from '@/src/components/auth-settings-feedback';
import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { PasswordField } from '@/src/components/password-field';
import { RecoveryCodesDisplay } from '@/src/components/recovery-codes-display';
import { useAuthSettingsAction } from '@/src/components/use-auth-settings-action';
import type { Logger } from '@/src/logging/logger';
import type {
	AuthSettingsService,
	AuthSettingsStatus,
} from '@/src/operations/auth-settings-service';
import { type FormEvent, useState } from 'react';

type RecoveryPageProps = {
	service: Pick<AuthSettingsService, 'reissueRecoveryCodes' | 'reenrollWithRecoveryCode'>;
	status: AuthSettingsStatus;
	/** リカバリーコードの件数・登録状態が変わったときに呼ぶ（状態の再読み込み） */
	onChanged: () => void;
	logger: Pick<Logger, 'log'>;
};

/** リカバリーコードの再発行。現在のパスワードによる追加認証が必要（要件 FR-018） */
function ReissueForm({ service, onChanged, logger }: Omit<RecoveryPageProps, 'status'>) {
	const { t } = useI18n();
	const { pending, feedback, setFeedback, run } = useAuthSettingsAction(logger);
	const [currentPassword, setCurrentPassword] = useState('');
	const [issuedCodes, setIssuedCodes] = useState<readonly string[] | null>(null);

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const result = await run('recovery.reissue_failed', () =>
			service.reissueRecoveryCodes({ currentPassword }),
		);
		setCurrentPassword('');
		if (result === undefined) return;
		if (!result.ok) {
			setFeedback({ kind: 'failure', failure: result });
			return;
		}
		setIssuedCodes(result.recoveryCodes.codes);
		setFeedback({
			kind: 'success',
			messageKey: 'recovery.reissue.done',
			params: { count: result.recoveryCodes.invalidatedCount },
		});
		onChanged();
	};

	return (
		<div className="flex flex-col gap-3">
			{issuedCodes !== null ? (
				<RecoveryCodesDisplay codes={issuedCodes} onDone={() => setIssuedCodes(null)} />
			) : (
				<form
					aria-labelledby="recovery-reissue-title"
					className="flex flex-col gap-3"
					onSubmit={(event) => void submit(event)}
				>
					<h3 id="recovery-reissue-title" className="font-bold">
						{t('recovery.reissue.title')}
					</h3>
					<p className="text-gray-600 dark:text-gray-400">{t('recovery.reissue.description')}</p>
					<PasswordField
						label={t('authSettings.currentPassword')}
						description={t('authSettings.currentPasswordDescription')}
						value={currentPassword}
						onChange={setCurrentPassword}
						autoComplete="current-password"
						disabled={pending}
					/>
					<div>
						<Button type="submit" variant="danger" disabled={pending}>
							{t('recovery.reissue.submit')}
						</Button>
					</div>
				</form>
			)}
			<div aria-live="polite">
				{pending && <p role="status">{t('authSettings.processing')}</p>}
				<AuthSettingsFeedback feedback={feedback} />
			</div>
		</div>
	);
}

/** リカバリーコードによる削除専用パスワードの再登録（要件 FR-017、AC-032・AC-033） */
function ReenrollForm({ service, onChanged, logger }: Omit<RecoveryPageProps, 'status'>) {
	const { t } = useI18n();
	const { pending, feedback, setFeedback, run } = useAuthSettingsAction(logger);
	const [recoveryCode, setRecoveryCode] = useState('');
	const [newPassword, setNewPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (newPassword !== confirmPassword) {
			setFeedback({ kind: 'confirm_mismatch' });
			return;
		}
		const result = await run('recovery.reenroll_failed', () =>
			service.reenrollWithRecoveryCode({ recoveryCode, newPassword }),
		);
		if (result === undefined) return;
		if (!result.ok) {
			setFeedback({ kind: 'failure', failure: result });
			if (result.kind === 'rejected') setRecoveryCode('');
			return;
		}
		setRecoveryCode('');
		setNewPassword('');
		setConfirmPassword('');
		setFeedback({
			kind: 'success',
			messageKey: 'recovery.reenroll.done',
			params: { count: result.remainingRecoveryCodes },
		});
		onChanged();
	};

	return (
		<form
			aria-labelledby="recovery-reenroll-title"
			className="flex flex-col gap-3"
			onSubmit={(event) => void submit(event)}
		>
			<h3 id="recovery-reenroll-title" className="font-bold">
				{t('recovery.reenroll.title')}
			</h3>
			<p className="text-gray-600 dark:text-gray-400">{t('recovery.reenroll.description')}</p>
			<PasswordField
				label={t('recovery.reenroll.code')}
				description={t('recovery.reenroll.codeDescription')}
				value={recoveryCode}
				onChange={setRecoveryCode}
				autoComplete="off"
				disabled={pending}
			/>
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
					{t('recovery.reenroll.submit')}
				</Button>
			</div>
			<div aria-live="polite">
				{pending && <p role="status">{t('authSettings.processing')}</p>}
				<AuthSettingsFeedback feedback={feedback} />
			</div>
		</form>
	);
}

/**
 * リカバリー画面（UI-009、要件 FR-017・FR-018）。
 * 未使用のリカバリーコードの件数を示し、再発行（追加認証が必要）とコードによる再登録を行う。
 * コードは発行時だけ表示し、削除の許可には使えないことを明示する。
 */
export function RecoveryPage({ service, status, onChanged, logger }: RecoveryPageProps) {
	const { t } = useI18n();
	return (
		<section aria-labelledby="recovery-title" className="mt-6 flex flex-col gap-4">
			<div>
				<h2 id="recovery-title" className="font-bold">
					{t('recovery.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('recovery.description')}</p>
			</div>
			<p>{t('recovery.remaining', { count: status.remainingRecoveryCodes })}</p>
			{status.passwordRegistered && (
				<ReissueForm service={service} onChanged={onChanged} logger={logger} />
			)}
			<ReenrollForm service={service} onChanged={onChanged} logger={logger} />
		</section>
	);
}
