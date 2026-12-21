import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import type { InitialSetupService } from '@/src/operations/initial-setup-service';
import type { GoogleAccount } from '@/src/schemas/google-account';
import { useEffect, useState } from 'react';

type AccountLoad =
	| { readonly status: 'loading' }
	| { readonly status: 'ready'; readonly accounts: readonly GoogleAccount[] }
	| { readonly status: 'failed' };

type SetupAccountStepProps = {
	service: Pick<InitialSetupService, 'listIdentifiedAccounts'>;
	logger: Pick<Logger, 'log'>;
	pending: boolean;
	onNext: () => void;
};

/**
 * 工程3: 操作する Google アカウントの識別確認（要件 FR-001、FR-021）。
 * Google Drive の画面から識別したアカウントを表示し、利用者に確認してもらう。
 * 識別済みのアカウントがない場合は先へ進めない。
 */
export function SetupAccountStep({ service, logger, pending, onNext }: SetupAccountStepProps) {
	const { t } = useI18n();
	const [load, setLoad] = useState<AccountLoad>({ status: 'loading' });
	const [version, setVersion] = useState(0);

	useEffect(() => {
		let active = true;
		service.listIdentifiedAccounts().then(
			(accounts) => {
				if (active) setLoad({ status: 'ready', accounts });
			},
			(error: unknown) => {
				if (active) setLoad({ status: 'failed' });
				logger
					.log({
						level: 'WARN',
						category: 'SYSTEM',
						event: 'setup.account_load_failed',
						message: '初期セットアップで識別済みのアカウントを読み込めませんでした',
						result: 'FAILURE',
						error,
						errorCode: normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' }).code,
					})
					.catch((logError: unknown) => {
						console.error('[LOG_PERSIST_FAILED] アカウントの読み込み失敗を記録できませんでした', {
							logError,
						});
					});
			},
		);
		return () => {
			active = false;
		};
	}, [service, logger, version]);

	const recheck = () => {
		setLoad({ status: 'loading' });
		setVersion((current) => current + 1);
	};

	const accounts = load.status === 'ready' ? load.accounts : [];

	return (
		<div className="flex flex-col gap-3">
			<p>{t('setup.account.description')}</p>
			<div aria-live="polite">
				{load.status === 'loading' && <p role="status">{t('setup.account.loading')}</p>}
				{load.status === 'failed' && (
					<p role="alert" className="flex items-center gap-1">
						<span aria-hidden="true">✕</span>
						{t('setup.account.loadFailed')}
					</p>
				)}
				{load.status === 'ready' && accounts.length === 0 && (
					<p className="flex items-center gap-1">
						<span aria-hidden="true">!</span>
						{t('setup.account.none')}
					</p>
				)}
			</div>
			{accounts.length > 0 && (
				<ul aria-label={t('setup.account.listLabel')} className="flex flex-col gap-1">
					{accounts.map((account) => (
						<li key={account.id} className="font-medium">
							{account.displayName === null
								? account.email
								: `${account.displayName}（${account.email}）`}
						</li>
					))}
				</ul>
			)}
			<div className="flex flex-wrap gap-2">
				<Button onClick={onNext} disabled={pending || accounts.length === 0}>
					{t('setup.account.confirm')}
				</Button>
				<Button variant="secondary" onClick={recheck} disabled={pending}>
					{t('setup.account.recheck')}
				</Button>
			</div>
		</div>
	);
}
