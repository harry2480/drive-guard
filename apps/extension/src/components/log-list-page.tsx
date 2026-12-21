import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import {
	EMPTY_LOG_FILTER_FORM_VALUES,
	LogFilterForm,
	type LogFilterFormValues,
	toLogSearchFilter,
} from '@/src/components/log-filter-form';
import {
	LogDeletionPanel,
	type RequestLogDeletionAuthorization,
} from '@/src/components/log-deletion-panel';
import { type CopyText, LogDetailPage } from '@/src/components/log-detail-page';
import { LogExportPanel } from '@/src/components/log-export-panel';
import { LogTable } from '@/src/components/log-table';
import type { LogEntryPredicate, LogExporter } from '@/src/logging/log-export';
import { type LogSearchFilter, matchesLogFilter } from '@/src/logging/log-filter';
import type { LogPage, LogPageRequest, LogQuerySource } from '@/src/logging/log-query';
import type { Logger } from '@/src/logging/logger';
import type { LogDeletionService } from '@/src/operations/log-deletion';
import type { LogEntry } from '@/src/schemas/log-entry';
import { getLocalTimeZone } from '@/src/utils/format-timestamp';
import { useEffect, useMemo, useState } from 'react';

/** 1ページに表示する件数の既定値 */
const DEFAULT_PAGE_SIZE = 50;

type LoadOutcome = { status: 'ready'; page: LogPage } | { status: 'failed' };
type LoadState = { status: 'loading' } | LoadOutcome;

/** どの取得条件に対する結果かを保持し、条件が変わったら読み込み中として扱う */
type LoadResult = { request: LogPageRequest; outcome: LoadOutcome };

type LogListPageProps = {
	/** ログの取得元。本番は IndexedDB、テストではフェイクに差し替える */
	source: LogQuerySource;
	/** 取得失敗を記録する共通 Logger */
	logger: Pick<Logger, 'log'>;
	/** ログのエクスポート処理（FR-040）。指定した場合は一覧の下にエクスポート操作を表示する */
	exporter?: LogExporter;
	/** ログの手動削除（FR-042）。指定した場合は一覧の下に削除操作を表示する */
	deleter?: Pick<LogDeletionService, 'deleteLogs'>;
	/** ログ削除に使う追加認証の要求。省略時は認証が必要な旨だけを表示する */
	requestDeletionAuthorization?: RequestLogDeletionAuthorization;
	pageSize?: number;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
	/** ログ詳細のコピー先。省略時はクリップボード */
	copyText?: CopyText;
};

/**
 * ログ一覧と検索・絞り込み画面（UI-010、要件 FR-037・FR-038）。
 *
 * 新しい順にページ単位で取得し、大量ログを一括でメモリに展開しない（NFR-002）。
 * 絞り込みは表示だけに作用し、ログの記録（Logger・LogSink）には関与しない（AC-069）。
 */
export function LogListPage({
	source,
	logger,
	exporter,
	deleter,
	requestDeletionAuthorization,
	pageSize = DEFAULT_PAGE_SIZE,
	timeZone,
	copyText,
}: LogListPageProps) {
	const { t } = useI18n();
	const [formValues, setFormValues] = useState<LogFilterFormValues>(EMPTY_LOG_FILTER_FORM_VALUES);
	const [filter, setFilter] = useState<LogSearchFilter>({});
	const [invalid, setInvalid] = useState(false);
	const [pageIndex, setPageIndex] = useState(0);
	const [result, setResult] = useState<LoadResult | null>(null);
	// 詳細を表示中のログ（UI-011）。一覧の条件とページは保持したまま切り替える
	const [selected, setSelected] = useState<LogEntry | null>(null);

	const request = useMemo<LogPageRequest>(
		() => ({ filter, offset: pageIndex * pageSize, limit: pageSize }),
		[filter, pageIndex, pageSize],
	);
	// エクスポートの「絞り込み条件で出力」には、一覧に適用中の条件と同じ判定を渡す（重複実装しない）
	const exportFilter = useMemo<LogEntryPredicate>(
		() => (entry) => matchesLogFilter(entry, filter),
		[filter],
	);
	const state: LoadState =
		result !== null && result.request === request ? result.outcome : { status: 'loading' };

	useEffect(() => {
		let active = true;
		source.search(request).then(
			(page) => {
				if (active) setResult({ request, outcome: { status: 'ready', page } });
			},
			(error: unknown) => {
				if (active) setResult({ request, outcome: { status: 'failed' } });
				logger
					.log({
						level: 'ERROR',
						category: 'LOGGING',
						event: 'log_list.search_failed',
						message: 'Failed to load the log list',
						result: 'FAILURE',
						error,
						errorCode: 'STORAGE_READ_FAILED',
					})
					.catch((logError: unknown) => {
						// ログの保存先自体が読み書きできない場合があるため、記録の失敗はコンソールに残す
						console.error('[LOG_PERSIST_FAILED] ログ一覧の取得失敗を記録できませんでした', {
							error,
							logError,
						});
					});
			},
		);
		return () => {
			active = false;
		};
	}, [source, logger, request]);

	const applyFilter = () => {
		const next = toLogSearchFilter(formValues);
		if (next === undefined) {
			setInvalid(true);
			return;
		}
		setInvalid(false);
		setFilter(next);
		setPageIndex(0);
	};

	const clearFilter = () => {
		setFormValues(EMPTY_LOG_FILTER_FORM_VALUES);
		setInvalid(false);
		setFilter({});
		setPageIndex(0);
	};

	// 同じ条件の新しいオブジェクトにして、同じページをもう一度取得する
	const reload = () => setFilter((current) => ({ ...current }));

	const pageNumber = pageIndex + 1;
	const loading = state.status === 'loading';

	if (selected !== null) {
		return (
			<LogDetailPage
				entry={selected}
				source={source}
				logger={logger}
				onSelect={setSelected}
				onBack={() => setSelected(null)}
				copyText={copyText}
				timeZone={timeZone}
			/>
		);
	}

	return (
		<section aria-labelledby="log-list-title" className="mt-4 flex flex-col gap-4">
			<div>
				<h2 id="log-list-title" className="font-bold">
					{t('logs.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('logs.description')}</p>
			</div>

			<LogFilterForm
				values={formValues}
				onChange={setFormValues}
				onSubmit={applyFilter}
				onClear={clearFilter}
				timeZone={timeZone ?? getLocalTimeZone()}
				invalid={invalid}
			/>

			<p role="status" className="min-h-5">
				{loading && t('logs.loading')}
				{state.status === 'ready' &&
					(state.page.entries.length === 0
						? t('logs.empty')
						: t('logs.shown', { page: pageNumber, count: state.page.entries.length }))}
			</p>

			{state.status === 'failed' && (
				<ErrorNotice code="STORAGE_READ_FAILED" detail={t('logs.loadFailed')}>
					<div>
						<Button variant="secondary" onClick={reload}>
							{t('logs.retry')}
						</Button>
					</div>
				</ErrorNotice>
			)}

			{state.status === 'ready' && state.page.entries.length > 0 && (
				<LogTable
					entries={state.page.entries}
					page={pageNumber}
					timeZone={timeZone}
					onSelect={setSelected}
				/>
			)}

			<nav aria-label={t('logs.pagination')} className="flex items-center gap-2">
				<Button
					variant="secondary"
					disabled={loading || pageIndex === 0}
					onClick={() => setPageIndex((index) => index - 1)}
				>
					{t('logs.previous')}
				</Button>
				<Button
					variant="secondary"
					disabled={state.status !== 'ready' || !state.page.hasMore}
					onClick={() => setPageIndex((index) => index + 1)}
				>
					{t('logs.next')}
				</Button>
			</nav>

			{exporter !== undefined && <LogExportPanel exporter={exporter} filter={exportFilter} />}

			{deleter !== undefined && (
				<LogDeletionPanel
					deleter={deleter}
					requestAuthorization={requestDeletionAuthorization}
					onDeleted={reload}
					timeZone={timeZone}
				/>
			)}
		</section>
	);
}
