import { AuthSettingsPage } from '@/src/components/auth-settings-page';
import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { RecoveryPage } from '@/src/components/recovery-page';
import { normalizeError } from '@/src/errors/normalize-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { Logger } from '@/src/logging/logger';
import type {
	AuthSettingsService,
	AuthSettingsStatus,
} from '@/src/operations/auth-settings-service';
import { useCallback, useEffect, useState } from 'react';

type LoadState =
	| { readonly status: 'loading' }
	| { readonly status: 'ready'; readonly value: AuthSettingsStatus }
	| { readonly status: 'failed'; readonly code: ErrorCode };

type AuthRecoverySettingsProps = {
	service: AuthSettingsService;
	logger: Pick<Logger, 'log'>;
};

/**
 * 認証設定（UI-008）とリカバリー（UI-009）を並べて表示する。
 * 登録状態とリカバリーコードの件数を読み込み、どちらかの画面で変更があれば読み直す。
 * 読み込めない場合は操作を表示しない（判定できない状態で変更させない）。
 */
export function AuthRecoverySettings({ service, logger }: AuthRecoverySettingsProps) {
	const { t } = useI18n();
	const [state, setState] = useState<LoadState>({ status: 'loading' });
	const [version, setVersion] = useState(0);
	const reload = useCallback(() => setVersion((current) => current + 1), []);

	useEffect(() => {
		let active = true;
		service.getStatus().then(
			(value) => {
				if (active) setState({ status: 'ready', value });
			},
			(error: unknown) => {
				const { code } = normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' });
				if (active) setState({ status: 'failed', code });
				logger
					.log({
						level: 'ERROR',
						category: 'AUTH',
						event: 'auth_settings.status_load_failed',
						message: '認証設定の状態を読み込めませんでした',
						result: 'FAILURE',
						error,
						errorCode: code,
					})
					.catch((logError: unknown) => {
						console.error('[LOG_PERSIST_FAILED] 認証設定の読み込み失敗を記録できませんでした', {
							code,
							logError,
						});
					});
			},
		);
		return () => {
			active = false;
		};
	}, [service, logger, version]);

	if (state.status === 'loading') {
		return (
			<p role="status" className="mt-6">
				{t('authSettings.loading')}
			</p>
		);
	}
	if (state.status === 'failed') {
		return (
			<div className="mt-6">
				<ErrorNotice code={state.code} detail={t('authSettings.loadFailed')}>
					<div>
						<Button
							variant="secondary"
							onClick={() => {
								setState({ status: 'loading' });
								reload();
							}}
						>
							{t('authSettings.retry')}
						</Button>
					</div>
				</ErrorNotice>
			</div>
		);
	}
	return (
		<>
			<AuthSettingsPage service={service} status={state.value} onChanged={reload} logger={logger} />
			<RecoveryPage service={service} status={state.value} onChanged={reload} logger={logger} />
		</>
	);
}
