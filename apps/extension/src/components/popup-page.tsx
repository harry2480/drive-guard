import { ExtensionStateSummary } from '@/src/components/extension-state-summary';
import { SelectionRegistrationPanel } from '@/src/components/selection-registration-panel';
import { useDashboardText } from '@/src/components/use-dashboard-text';
import type { Logger } from '@/src/logging/logger';
import type { SelectionRegistrationGateway } from '@/src/operations/selection-registration-port';
import type { ExtensionState } from '@/src/schemas/local-settings';
import { useEffect, useState } from 'react';

type PopupPageProps = {
	/** 現在の状態の取得元。本番は chrome.storage.local、テストではフェイクに差し替える */
	loadState: () => Promise<ExtensionState>;
	/** 取得失敗を記録する共通 Logger */
	logger: Pick<Logger, 'log'>;
	dashboardUrl: string;
	settingsUrl: string;
	/** 初期セットアップ（UI-001）の URL。初期設定が未完了（SETUP_REQUIRED）の場合だけ導線を表示する */
	setupUrl?: string;
	/** Google Drive で選択中のリソースの登録（FR-002）。テストではフェイクに差し替える */
	selectionRegistration: SelectionRegistrationGateway;
};

type StateLoad =
	{ status: 'loading' } | { status: 'ready'; state: ExtensionState } | { status: 'failed' };

const LINK_CLASS =
	'inline-flex items-center gap-1 rounded border border-gray-400 px-3 py-1.5 font-medium text-blue-800 underline hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-gray-500 dark:text-blue-300 dark:hover:bg-gray-800 dark:focus-visible:outline-blue-300';

/**
 * 拡張機能ポップアップ（UI-002）。現在の状態と、主要画面（ダッシュボード・設定）への導線を表示する。
 * 状態を読み込めない場合は「状態を確認できません」と表示し、保護が有効とはみなさない。
 */
export function PopupPage({
	loadState,
	logger,
	dashboardUrl,
	settingsUrl,
	setupUrl,
	selectionRegistration,
}: PopupPageProps) {
	const { text } = useDashboardText();
	const [load, setLoad] = useState<StateLoad>({ status: 'loading' });

	useEffect(() => {
		let active = true;
		loadState().then(
			(state) => {
				if (active) setLoad({ status: 'ready', state });
			},
			(error: unknown) => {
				if (active) setLoad({ status: 'failed' });
				logger
					.log({
						level: 'WARN',
						category: 'SYSTEM',
						event: 'popup.state_load_failed',
						message: 'ポップアップで拡張機能の状態を読み込めませんでした',
						result: 'FAILURE',
						error,
						errorCode: 'STORAGE_READ_FAILED',
					})
					.catch((logError: unknown) => {
						// ログの保存先自体が読み書きできない場合があるため、記録の失敗はコンソールに残す
						console.error(
							'[LOG_PERSIST_FAILED] ポップアップの状態読み込み失敗を記録できませんでした',
							{
								error,
								logError,
							},
						);
					});
			},
		);
		return () => {
			active = false;
		};
	}, [loadState, logger]);

	return (
		<div className="mt-3 flex w-80 flex-col gap-4">
			{load.status === 'loading' ? (
				<p role="status">{text('state.loading')}</p>
			) : (
				<ExtensionStateSummary
					headingId="popup-state-title"
					state={load.status === 'ready' ? load.state : null}
				/>
			)}
			<SelectionRegistrationPanel gateway={selectionRegistration} logger={logger} />
			<nav aria-label={text('popup.navigation')}>
				<ul className="flex flex-col gap-2">
					{setupUrl !== undefined && load.status === 'ready' && load.state === 'SETUP_REQUIRED' && (
						<li>
							<a href={setupUrl} target="_blank" rel="noreferrer" className={LINK_CLASS}>
								{text('popup.openSetup')}
								<span className="sr-only">{text('popup.opensInNewTab')}</span>
							</a>
						</li>
					)}
					<li>
						<a href={dashboardUrl} target="_blank" rel="noreferrer" className={LINK_CLASS}>
							{text('popup.openDashboard')}
							<span className="sr-only">{text('popup.opensInNewTab')}</span>
						</a>
					</li>
					<li>
						<a href={settingsUrl} target="_blank" rel="noreferrer" className={LINK_CLASS}>
							{text('popup.openSettings')}
							<span className="sr-only">{text('popup.opensInNewTab')}</span>
						</a>
					</li>
				</ul>
			</nav>
		</div>
	);
}
