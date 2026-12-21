import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { ExtensionStateSummary } from '@/src/components/extension-state-summary';
import { useDashboardText } from '@/src/components/use-dashboard-text';
import type {
	CappedCount,
	DashboardDataSource,
	DashboardSection,
	DashboardSnapshot,
} from '@/src/dashboard/dashboard-snapshot';
import { deriveLogStorageStatus } from '@/src/dashboard/dashboard-summary';
import type { Logger } from '@/src/logging/logger';
import { formatBytes } from '@/src/utils/format-bytes';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

type DashboardPageProps = {
	/** 表示データの取得元。本番はストレージ・IndexedDB、テストではフェイクに差し替える */
	source: DashboardDataSource;
	/** 取得失敗を記録する共通 Logger */
	logger: Pick<Logger, 'log'>;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

type Outcome = { status: 'ready'; snapshot: DashboardSnapshot } | { status: 'failed' };
type Load = { status: 'loading' } | Outcome;

/** どの読み込み要求に対する結果かを保持し、再読み込み中は読み込み中として扱う */
type LoadResult = { requestId: number; outcome: Outcome };

const CARD_CLASS = 'flex flex-col gap-2 rounded border border-gray-300 p-3 dark:border-gray-700';

/** 1項目分の表示。取得できなかった項目は 0 件などに見せず、取得できなかったことを表示する */
function SectionValue<T>({
	section,
	children,
}: {
	section: DashboardSection<T>;
	children: (value: T) => ReactNode;
}) {
	const { text } = useDashboardText();
	if (section.status === 'unavailable') {
		return (
			<span className="text-amber-900 dark:text-amber-200">
				<span aria-hidden="true">! </span>
				{text('dashboard.unavailable', { code: section.errorCode })}
			</span>
		);
	}
	return <>{children(section.value)}</>;
}

/**
 * ダッシュボード（UI-003、要件 13.2）。
 * 保護状態、保護対象数、識別済みアカウント、最近の操作・遮断・認証失敗、未解消のエラー、
 * ログ保存状態・使用容量、最終診断日時、拡張機能バージョンを表示する。
 */
export function DashboardPage({ source, logger, timeZone }: DashboardPageProps) {
	const { locale, text } = useDashboardText();
	const [requestId, setRequestId] = useState(0);
	const [result, setResult] = useState<LoadResult | null>(null);
	const load: Load =
		result !== null && result.requestId === requestId ? result.outcome : { status: 'loading' };

	useEffect(() => {
		let active = true;
		source.load().then(
			(snapshot) => {
				if (active) setResult({ requestId, outcome: { status: 'ready', snapshot } });
			},
			(error: unknown) => {
				if (active) setResult({ requestId, outcome: { status: 'failed' } });
				logger
					.log({
						level: 'ERROR',
						category: 'SYSTEM',
						event: 'dashboard.load_failed',
						message: 'ダッシュボードを読み込めませんでした',
						result: 'FAILURE',
						error,
						errorCode: 'STORAGE_READ_FAILED',
					})
					.catch((logError: unknown) => {
						// ログの保存先自体が読み書きできない場合があるため、記録の失敗はコンソールに残す
						console.error(
							'[LOG_PERSIST_FAILED] ダッシュボードの読み込み失敗を記録できませんでした',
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
	}, [source, logger, requestId]);

	const reload = useCallback(() => setRequestId((id) => id + 1), []);
	const formatCount = (value: CappedCount) =>
		text(value.capped ? 'dashboard.countCapped' : 'dashboard.count', { count: value.count });
	const formatTime = (iso: string) => formatTimestamp(iso, locale, timeZone);

	const reloadButton = (
		<div>
			<Button variant="secondary" onClick={reload} disabled={load.status === 'loading'}>
				{text('dashboard.reload')}
			</Button>
		</div>
	);

	if (load.status === 'loading') {
		return (
			<div className="mt-4 flex flex-col gap-4">
				<p role="status">{text('dashboard.loading')}</p>
			</div>
		);
	}
	if (load.status === 'failed') {
		return (
			<div className="mt-4 flex flex-col gap-4">
				<ErrorNotice code="STORAGE_READ_FAILED" detail={text('dashboard.loadFailed')}>
					{reloadButton}
				</ErrorNotice>
			</div>
		);
	}

	const { snapshot } = load;
	const logStatus = deriveLogStorageStatus(snapshot.logStorage, snapshot.unresolvedIssues);
	const days = snapshot.recentPeriodDays;

	return (
		<div className="mt-4 flex max-w-3xl flex-col gap-4">
			<p className="text-gray-600 dark:text-gray-400">{text('dashboard.description')}</p>
			{reloadButton}

			<div className={CARD_CLASS}>
				<ExtensionStateSummary
					headingId="dashboard-state-title"
					state={snapshot.extensionState.status === 'ready' ? snapshot.extensionState.value : null}
				/>
			</div>

			<section aria-labelledby="dashboard-issues-title" className={CARD_CLASS}>
				<h2 id="dashboard-issues-title" className="font-bold">
					{text('dashboard.issues.title')}
				</h2>
				<SectionValue section={snapshot.unresolvedIssues}>
					{(issues) =>
						issues.length === 0 ? (
							<p>{text('dashboard.issues.empty')}</p>
						) : (
							<ul className="flex flex-col gap-1">
								{issues.map((issue) => (
									<li key={issue.source} className="text-red-900 dark:text-red-200">
										<span aria-hidden="true">✕ </span>
										{issue.source === 'UNKNOWN'
											? text('dashboard.issues.unknownSource')
											: text('dashboard.issues.source', { source: issue.source })}
										{issue.errorCode !== null && (
											<>
												{' '}
												<code className="font-mono select-all">
													{text('dashboard.issues.code', { code: issue.errorCode })}
												</code>
											</>
										)}
									</li>
								))}
							</ul>
						)
					}
				</SectionValue>
			</section>

			<section aria-labelledby="dashboard-summary-title" className={CARD_CLASS}>
				<h2 id="dashboard-summary-title" className="font-bold">
					{text('dashboard.summary.title')}
				</h2>
				<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
					<dt>{text('dashboard.protectedCount')}</dt>
					<dd>
						<SectionValue section={snapshot.protectedResourceCount}>
							{(count) => text('dashboard.protectedCount.value', { count })}
						</SectionValue>
					</dd>
					<dt>{text('dashboard.recentBlocked', { days })}</dt>
					<dd>
						<SectionValue section={snapshot.recentBlockedCount}>{formatCount}</SectionValue>
					</dd>
					<dt>{text('dashboard.recentAuthFailures', { days })}</dt>
					<dd>
						<SectionValue section={snapshot.recentAuthFailureCount}>{formatCount}</SectionValue>
					</dd>
					<dt>{text('dashboard.lastDiagnostic')}</dt>
					<dd>
						<SectionValue section={snapshot.lastDiagnosticAt}>
							{(at) => (at === null ? text('dashboard.lastDiagnostic.none') : formatTime(at))}
						</SectionValue>
					</dd>
					<dt>{text('dashboard.version')}</dt>
					<dd>
						<code className="font-mono">{snapshot.extensionVersion}</code>
					</dd>
				</dl>
			</section>

			<section aria-labelledby="dashboard-accounts-title" className={CARD_CLASS}>
				<h2 id="dashboard-accounts-title" className="font-bold">
					{text('dashboard.accounts.title')}
				</h2>
				<SectionValue section={snapshot.accounts}>
					{(accounts) =>
						accounts.length === 0 ? (
							<p>{text('dashboard.accounts.empty')}</p>
						) : (
							<ul className="flex flex-col gap-1">
								{accounts.map((account) => (
									<li key={account.id}>
										{account.displayName === null
											? account.email
											: `${account.displayName} <${account.email}>`}{' '}
										<span className="text-gray-600 dark:text-gray-400">
											(
											{text(
												account.identificationStatus === 'identified'
													? 'dashboard.accounts.identified'
													: 'dashboard.accounts.unresolved',
											)}
											)
										</span>
									</li>
								))}
							</ul>
						)
					}
				</SectionValue>
			</section>

			<section aria-labelledby="dashboard-operations-title" className={CARD_CLASS}>
				<h2 id="dashboard-operations-title" className="font-bold">
					{text('dashboard.operations.title')}
				</h2>
				<SectionValue section={snapshot.recentOperations}>
					{(operations) =>
						operations.length === 0 ? (
							<p>{text('dashboard.operations.empty')}</p>
						) : (
							<table className="w-full border-collapse text-left">
								<caption className="sr-only">{text('dashboard.operations.caption')}</caption>
								<thead>
									<tr className="border-b border-gray-300 dark:border-gray-700">
										<th scope="col" className="py-1 pr-2">
											{text('dashboard.operations.startedAt')}
										</th>
										<th scope="col" className="py-1 pr-2">
											{text('dashboard.operations.operation')}
										</th>
										<th scope="col" className="py-1 pr-2">
											{text('dashboard.operations.status')}
										</th>
										<th scope="col" className="py-1 pr-2">
											{text('dashboard.operations.result')}
										</th>
									</tr>
								</thead>
								<tbody>
									{operations.map((operation) => (
										<tr
											key={operation.id}
											className="border-b border-gray-200 dark:border-gray-800"
										>
											<td className="py-1 pr-2">{formatTime(operation.startedAt)}</td>
											<td className="py-1 pr-2 font-mono">{operation.operation}</td>
											<td className="py-1 pr-2 font-mono">{operation.status}</td>
											<td className="py-1 pr-2 font-mono">
												{operation.result ?? text('dashboard.operations.none')}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						)
					}
				</SectionValue>
			</section>

			<section aria-labelledby="dashboard-logs-title" className={CARD_CLASS}>
				<h2 id="dashboard-logs-title" className="font-bold">
					{text('dashboard.logs.title')}
				</h2>
				<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
					<dt>{text('dashboard.logs.status')}</dt>
					<dd data-log-status={logStatus}>
						<span aria-hidden="true">{logStatus === 'OK' ? '✓ ' : '! '}</span>
						{text(`dashboard.logs.status.${logStatus}`)}
					</dd>
					<dt>{text('dashboard.logs.usage')}</dt>
					<dd>
						<SectionValue section={snapshot.logStorage}>
							{(usage) =>
								text('dashboard.logs.usage.value', {
									size: formatBytes(usage.bytes, locale),
									maxSize: formatBytes(usage.maxBytes, locale),
									count: usage.entryCount.toLocaleString(locale),
									maxCount: usage.maxCount.toLocaleString(locale),
								})
							}
						</SectionValue>
					</dd>
				</dl>
			</section>
		</div>
	);
}
