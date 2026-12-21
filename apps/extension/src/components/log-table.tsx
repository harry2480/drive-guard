import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { StatusBadge } from '@/src/components/status-badge';
import type { LogLevel } from '@/src/schemas/enums';
import type { LogEntry } from '@/src/schemas/log-entry';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import type { ComponentProps } from 'react';

/** ログレベルごとのバッジの色調。ログ一覧と詳細で共有する */
export const LOG_LEVEL_TONES: Record<LogLevel, ComponentProps<typeof StatusBadge>['tone']> = {
	DEBUG: 'info',
	INFO: 'info',
	WARN: 'warning',
	ERROR: 'error',
	FATAL: 'error',
};

/** FR-037 の表示項目。並び順が列の順になる */
const COLUMNS = [
	'timestamp',
	'level',
	'category',
	'module',
	'event',
	'operation',
	'result',
	'duration',
	'message',
] as const;

type LogTableProps = {
	entries: readonly LogEntry[];
	page: number;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
	/** 指定した場合は各行に詳細ボタンを表示し、押されたログを渡す */
	onSelect?: (entry: LogEntry) => void;
};

/** ログ一覧の表（要件 FR-037）。日時は利用者のタイムゾーンで表示する */
export function LogTable({ entries, page, timeZone, onSelect }: LogTableProps) {
	const { locale, t } = useI18n();
	const none = t('logs.none');
	return (
		<div className="overflow-x-auto">
			<table className="w-full border-collapse text-left text-xs">
				<caption className="sr-only">{t('logs.table.caption', { page })}</caption>
				<thead>
					<tr className="border-b border-gray-400 dark:border-gray-600">
						{COLUMNS.map((column) => (
							<th key={column} scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
								{t(`logs.column.${column}`)}
							</th>
						))}
						{onSelect !== undefined && (
							<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
								{t('logs.column.detail')}
							</th>
						)}
					</tr>
				</thead>
				<tbody>
					{entries.map((entry) => {
						const time = formatTimestamp(entry.timestamp, locale, timeZone);
						return (
							<tr
								key={entry.id}
								className="border-b border-gray-200 align-top dark:border-gray-800"
							>
								<td className="px-2 py-1 whitespace-nowrap">
									<time dateTime={entry.timestamp}>{time}</time>
								</td>
								<td className="px-2 py-1">
									<StatusBadge tone={LOG_LEVEL_TONES[entry.level]} label={entry.level} />
								</td>
								<td className="px-2 py-1">{entry.category}</td>
								<td className="px-2 py-1 font-mono">{entry.module}</td>
								<td className="px-2 py-1 font-mono">{entry.event}</td>
								<td className="px-2 py-1">{entry.operation ?? none}</td>
								<td className="px-2 py-1">{entry.result}</td>
								<td className="px-2 py-1 whitespace-nowrap">
									{entry.durationMs === null ? none : t('logs.duration', { ms: entry.durationMs })}
								</td>
								<td className="px-2 py-1 break-all">{entry.message}</td>
								{onSelect !== undefined && (
									<td className="px-2 py-1">
										<Button
											variant="secondary"
											aria-label={t('logs.detail.openLabel', { time })}
											onClick={() => onSelect(entry)}
										>
											{t('logs.detail.open')}
										</Button>
									</td>
								)}
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
