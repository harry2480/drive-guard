import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import type { LogQuerySource } from '@/src/logging/log-query';
import {
	buildTraceTimeline,
	collectTraceEntries,
	type TraceEntries,
} from '@/src/logging/log-trace';
import type { Logger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';
import { useEffect, useMemo, useState } from 'react';

type LoadOutcome = { status: 'ready'; trace: TraceEntries } | { status: 'failed' };

/** どの取得に対する結果かを保持し、対象や再試行の要求が変わったら読み込み中として扱う */
type LoadResult = { key: string; outcome: LoadOutcome };

type LogTraceViewProps = {
	/** 表示中のログ。同じ Trace ID のログを取得し、この行を強調する */
	entry: LogEntry;
	source: LogQuerySource;
	logger: Pick<Logger, 'log'>;
	/** トレース内の別のログを選んだときに呼ぶ */
	onSelect: (entry: LogEntry) => void;
	/** 1つの Trace で取得する最大件数 */
	maxEntries?: number;
};

/**
 * 操作トレース（UI-012、要件 FR-039）。
 * 同一 Trace ID のログを Span の親子関係つきで古い順に並べ、Trace 開始からの経過時間と各処理の実行時間を示す。
 */
export function LogTraceView({ entry, source, logger, onSelect, maxEntries }: LogTraceViewProps) {
	const { t } = useI18n();
	const traceId = entry.traceId;
	const [attempt, setAttempt] = useState(0);
	const [result, setResult] = useState<LoadResult | null>(null);
	const key = `${traceId ?? ''}:${attempt}`;

	useEffect(() => {
		if (traceId === null) return;
		let active = true;
		collectTraceEntries(source, traceId, { maxEntries }).then(
			(trace) => {
				if (active) setResult({ key, outcome: { status: 'ready', trace } });
			},
			(error: unknown) => {
				if (active) setResult({ key, outcome: { status: 'failed' } });
				logger
					.log({
						level: 'ERROR',
						category: 'LOGGING',
						event: 'log_trace.search_failed',
						message: 'Failed to load the operation trace',
						result: 'FAILURE',
						error,
						errorCode: 'STORAGE_READ_FAILED',
					})
					.catch((logError: unknown) => {
						// ログの保存先自体が読み書きできない場合があるため、記録の失敗はコンソールに残す
						console.error('[LOG_PERSIST_FAILED] 操作トレースの取得失敗を記録できませんでした', {
							error,
							logError,
						});
					});
			},
		);
		return () => {
			active = false;
		};
	}, [source, logger, traceId, maxEntries, key]);

	const state = result !== null && result.key === key ? result.outcome : null;
	const rows = useMemo(
		() => (state?.status === 'ready' ? buildTraceTimeline(state.trace.entries) : []),
		[state],
	);

	return (
		<section aria-labelledby="log-trace-title" className="flex flex-col gap-2">
			<h3 id="log-trace-title" className="font-bold">
				{t('logs.trace.title')}
			</h3>
			{traceId === null ? (
				<p>{t('logs.trace.noTrace')}</p>
			) : (
				<>
					<p className="text-gray-600 break-all dark:text-gray-400">
						{t('logs.trace.description', { traceId })}
					</p>
					<p role="status" className="min-h-5">
						{state === null && t('logs.trace.loading')}
						{state?.status === 'ready' &&
							state.trace.truncated &&
							t('logs.trace.truncated', { count: state.trace.entries.length })}
					</p>
					{state?.status === 'failed' && (
						<ErrorNotice code="STORAGE_READ_FAILED" detail={t('logs.trace.loadFailed')}>
							<div>
								<Button variant="secondary" onClick={() => setAttempt((count) => count + 1)}>
									{t('logs.retry')}
								</Button>
							</div>
						</ErrorNotice>
					)}
					{state?.status === 'ready' && (
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-left text-xs">
								<caption className="sr-only">
									{t('logs.trace.caption', { count: rows.length })}
								</caption>
								<thead>
									<tr className="border-b border-gray-400 dark:border-gray-600">
										<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
											{t('logs.trace.column.offset')}
										</th>
										<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
											{t('logs.trace.column.event')}
										</th>
										<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
											{t('logs.column.module')}
										</th>
										<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
											{t('logs.filter.spanId')}
										</th>
										<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
											{t('logs.column.result')}
										</th>
										<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
											{t('logs.column.duration')}
										</th>
									</tr>
								</thead>
								<tbody>
									{rows.map((row) => {
										const current = row.entry.id === entry.id;
										return (
											<tr
												key={row.entry.id}
												aria-current={current ? 'true' : undefined}
												className={`border-b border-gray-200 align-top dark:border-gray-800 ${current ? 'bg-blue-50 dark:bg-blue-950' : ''}`}
											>
												<td className="px-2 py-1 whitespace-nowrap">
													{t('logs.trace.offset', { ms: row.offsetMs })}
												</td>
												<td className="px-2 py-1">
													<div
														className="flex items-start gap-1"
														style={{ paddingInlineStart: `${row.depth * 1.25}rem` }}
													>
														<span className="sr-only">
															{t('logs.trace.depth', { depth: row.depth })}
														</span>
														{row.depth > 0 && <span aria-hidden="true">└</span>}
														{current ? (
															<span className="font-mono font-bold">
																<span aria-hidden="true">▶ </span>
																{row.entry.event}
																<span className="sr-only"> {t('logs.trace.current')}</span>
															</span>
														) : (
															<button
																type="button"
																className="font-mono text-blue-700 underline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300"
																onClick={() => onSelect(row.entry)}
															>
																{row.entry.event}
															</button>
														)}
													</div>
												</td>
												<td className="px-2 py-1 font-mono">{row.entry.module}</td>
												<td className="px-2 py-1 font-mono break-all">
													{row.entry.spanId ?? t('logs.none')}
												</td>
												<td className="px-2 py-1">{row.entry.result}</td>
												<td className="px-2 py-1 whitespace-nowrap">
													{row.entry.durationMs === null
														? t('logs.none')
														: t('logs.duration', { ms: row.entry.durationMs })}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}
				</>
			)}
		</section>
	);
}
