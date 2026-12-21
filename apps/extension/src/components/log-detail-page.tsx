import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { LOG_LEVEL_TONES } from '@/src/components/log-table';
import { LogTraceView } from '@/src/components/log-trace-view';
import { StatusBadge } from '@/src/components/status-badge';
import type { LogQuerySource } from '@/src/logging/log-query';
import type { Logger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import { type ReactNode, useEffect, useRef, useState } from 'react';

/** クリップボードへの書き込み。本番は navigator.clipboard、テストではフェイクに差し替える */
export type CopyText = (text: string) => Promise<void>;

const copyToClipboard: CopyText = (text) => navigator.clipboard.writeText(text);

/** コピーするログ詳細。構造化ログをそのまま JSON にする（記録時にサニタイズ済み） */
const formatLogEntryForCopy = (entry: LogEntry): string => JSON.stringify(entry, null, 2);

type CopyState = 'idle' | 'copied' | 'failed';

type LogDetailPageProps = {
	entry: LogEntry;
	/** 同一 Trace のログの取得元。ログ一覧と同じものを使う */
	source: LogQuerySource;
	logger: Pick<Logger, 'log'>;
	/** トレース内の別のログを選んだときに呼ぶ */
	onSelect: (entry: LogEntry) => void;
	/** ログ一覧に戻る */
	onBack: () => void;
	copyText?: CopyText;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="flex flex-col gap-1">
			<h3 className="font-bold">{title}</h3>
			{children}
		</section>
	);
}

function DetailItem({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex flex-wrap gap-x-2">
			<dt className="font-bold">{label}</dt>
			<dd className="font-mono break-all">{children}</dd>
		</div>
	);
}

const PRE_CLASS =
	'max-h-96 overflow-auto rounded border border-gray-300 bg-gray-50 p-2 font-mono text-xs whitespace-pre-wrap break-all dark:border-gray-700 dark:bg-gray-900';

/**
 * ログ詳細画面（UI-011、要件 FR-039）。
 * 構造化データ・エラー詳細・スタックトレース・関連する操作と、同一 Trace の操作トレース（UI-012）を表示する。
 * ログは表示のために読むだけで、記録内容を変更しない。
 */
export function LogDetailPage({
	entry,
	source,
	logger,
	onSelect,
	onBack,
	copyText = copyToClipboard,
	timeZone,
}: LogDetailPageProps) {
	const { locale, t } = useI18n();
	const none = t('logs.none');
	const headingRef = useRef<HTMLHeadingElement>(null);
	const [copy, setCopy] = useState<{ entryId: string; state: CopyState } | null>(null);
	const copyState = copy !== null && copy.entryId === entry.id ? copy.state : 'idle';

	// 一覧やトレースから開いたとき、スクリーンリーダー・キーボード利用者が詳細の先頭から読めるようにする
	useEffect(() => {
		headingRef.current?.focus();
	}, [entry.id]);

	const copyDetail = () => {
		const entryId = entry.id;
		copyText(formatLogEntryForCopy(entry)).then(
			() => setCopy({ entryId, state: 'copied' }),
			(error: unknown) => {
				setCopy({ entryId, state: 'failed' });
				logger
					.log({
						level: 'WARN',
						category: 'LOGGING',
						event: 'log_detail.copy_failed',
						message: 'Failed to copy the log details',
						result: 'FAILURE',
						error,
					})
					.catch((logError: unknown) => {
						console.error('[LOG_PERSIST_FAILED] ログ詳細のコピー失敗を記録できませんでした', {
							error,
							logError,
						});
					});
			},
		);
	};

	return (
		<section aria-labelledby="log-detail-title" className="mt-4 flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-2">
				<h2
					id="log-detail-title"
					ref={headingRef}
					tabIndex={-1}
					className="mr-auto font-bold focus-visible:outline-2 focus-visible:outline-blue-600"
				>
					{t('logs.detail.title')}
				</h2>
				<Button variant="secondary" onClick={onBack}>
					{t('logs.detail.back')}
				</Button>
				<Button variant="secondary" onClick={copyDetail}>
					{t('logs.detail.copy')}
				</Button>
			</div>

			<p role="status" className="min-h-5">
				{copyState === 'copied' && t('logs.detail.copied')}
				{copyState === 'failed' && (
					<span className="text-red-800 dark:text-red-200">
						<span aria-hidden="true">✕ </span>
						{t('logs.detail.copyFailed')}
					</span>
				)}
			</p>

			<dl className="flex flex-col gap-1">
				<DetailItem label={t('logs.column.timestamp')}>
					<time dateTime={entry.timestamp}>
						{formatTimestamp(entry.timestamp, locale, timeZone)}
					</time>
				</DetailItem>
				<DetailItem label={t('logs.column.level')}>
					<StatusBadge tone={LOG_LEVEL_TONES[entry.level]} label={entry.level} />
				</DetailItem>
				<DetailItem label={t('logs.column.event')}>{entry.event}</DetailItem>
				<DetailItem label={t('logs.column.message')}>{entry.message}</DetailItem>
			</dl>

			<DetailSection title={t('logs.detail.error')}>
				{entry.errorCode === null && entry.errorMessage === null ? (
					<p>{t('logs.detail.noError')}</p>
				) : (
					<dl className="flex flex-col gap-1">
						<DetailItem label={t('logs.filter.errorCode')}>{entry.errorCode ?? none}</DetailItem>
						<DetailItem label={t('logs.detail.errorMessage')}>
							{entry.errorMessage ?? none}
						</DetailItem>
					</dl>
				)}
			</DetailSection>

			<DetailSection title={t('logs.detail.stackTrace')}>
				{entry.stackTrace === null ? (
					<p>{t('logs.detail.noStackTrace')}</p>
				) : (
					<pre aria-label={t('logs.detail.stackTrace')} className={PRE_CLASS}>
						{entry.stackTrace}
					</pre>
				)}
			</DetailSection>

			<DetailSection title={t('logs.detail.related')}>
				<dl className="flex flex-col gap-1">
					<DetailItem label={t('logs.filter.operation')}>{entry.operation ?? none}</DetailItem>
					<DetailItem label={t('logs.detail.operationId')}>{entry.operationId ?? none}</DetailItem>
					<DetailItem label={t('logs.filter.result')}>{entry.result}</DetailItem>
					<DetailItem label={t('logs.filter.accountId')}>{entry.accountId ?? none}</DetailItem>
					<DetailItem label={t('logs.filter.resourceId')}>
						{entry.resourceIds.length === 0 ? none : entry.resourceIds.join(', ')}
					</DetailItem>
				</dl>
			</DetailSection>

			<LogTraceView entry={entry} source={source} logger={logger} onSelect={onSelect} />

			<DetailSection title={t('logs.detail.structured')}>
				<pre aria-label={t('logs.detail.structured')} className={PRE_CLASS}>
					{formatLogEntryForCopy(entry)}
				</pre>
			</DetailSection>
		</section>
	);
}
