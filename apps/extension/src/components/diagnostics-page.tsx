import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { StatusBadge } from '@/src/components/status-badge';
import type { DiagnosticReport, DiagnosticStatus } from '@/src/diagnostics/diagnostic-result';
import type { DiagnosticsRunner } from '@/src/diagnostics/diagnostics-runner';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import { type ComponentProps, useState } from 'react';

const STATUS_TONES: Record<DiagnosticStatus, ComponentProps<typeof StatusBadge>['tone']> = {
	PASS: 'success',
	WARN: 'warning',
	FAIL: 'error',
	UNKNOWN: 'info',
};

type RunState =
	| { readonly status: 'idle' }
	| { readonly status: 'running' }
	| { readonly status: 'done'; readonly report: DiagnosticReport }
	| { readonly status: 'failed' };

type DiagnosticsPageProps = {
	runner: DiagnosticsRunner;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

/**
 * 診断画面（UI-013、要件 FR-024・AC-050）。
 * 診断を実行し、各項目の結果を PASS・WARN・FAIL・UNKNOWN で表示する。結果は色・記号・文言で区別する。
 * 診断の開始・各項目の結果・終了結果の記録は診断処理側の Logger で行う。
 */
export function DiagnosticsPage({ runner, timeZone }: DiagnosticsPageProps) {
	const { locale, t } = useI18n();
	const [state, setState] = useState<RunState>({ status: 'idle' });

	const run = async () => {
		setState({ status: 'running' });
		try {
			setState({ status: 'done', report: await runner.run() });
		} catch (error) {
			// 診断処理は個々の診断の失敗では reject しない。ここに来るのは想定外の異常
			console.error('[UNKNOWN_ERROR] 診断を実行できませんでした', error);
			setState({ status: 'failed' });
		}
	};

	const running = state.status === 'running';

	return (
		<section aria-labelledby="diagnostics-title" className="mt-4 flex flex-col gap-4">
			<div>
				<h2 id="diagnostics-title" className="font-bold">
					{t('diagnostics.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('diagnostics.description')}</p>
			</div>

			<div>
				<Button disabled={running} onClick={() => void run()}>
					{t('diagnostics.run')}
				</Button>
			</div>

			<p role="status" className="min-h-5">
				{state.status === 'idle' && t('diagnostics.notRun')}
				{running && t('diagnostics.running')}
				{state.status === 'done' &&
					t('diagnostics.completed', {
						status: t(`diagnostics.status.${state.report.overall}`),
						durationMs: state.report.durationMs,
					})}
			</p>

			{state.status === 'failed' && (
				<ErrorNotice code="UNKNOWN_ERROR" detail={t('diagnostics.failed')} />
			)}

			{state.status === 'done' && (
				<>
					<p>
						<time dateTime={state.report.finishedAt}>
							{t('diagnostics.finishedAt', {
								finishedAt: formatTimestamp(state.report.finishedAt, locale, timeZone),
							})}
						</time>
					</p>
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left text-sm">
							<caption className="sr-only">{t('diagnostics.title')}</caption>
							<thead>
								<tr className="border-b border-gray-400 dark:border-gray-600">
									<th scope="col" className="px-2 py-1 font-bold">
										{t('diagnostics.column.item')}
									</th>
									<th scope="col" className="px-2 py-1 font-bold">
										{t('diagnostics.column.status')}
									</th>
									<th scope="col" className="px-2 py-1 font-bold">
										{t('diagnostics.column.detail')}
									</th>
									<th scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
										{t('diagnostics.column.duration')}
									</th>
								</tr>
							</thead>
							<tbody>
								{state.report.items.map((item) => (
									<tr
										key={item.id}
										data-item={item.id}
										className="border-b border-gray-200 align-top dark:border-gray-800"
									>
										<th scope="row" className="px-2 py-1 text-left font-normal">
											{t(`diagnostics.item.${item.id}`)}
										</th>
										<td className="px-2 py-1 whitespace-nowrap">
											<StatusBadge
												tone={STATUS_TONES[item.status]}
												label={t(`diagnostics.status.${item.status}`)}
											/>
										</td>
										<td className="px-2 py-1">
											<p>{t(`diagnostics.reason.${item.reason}`)}</p>
											{item.detail !== null && (
												<p className="font-mono text-xs break-all">{item.detail}</p>
											)}
											{item.errorCode !== null && (
												<p className="text-xs">
													{t('error.codeLabel')}:{' '}
													<code className="font-mono select-all">{item.errorCode}</code>
												</p>
											)}
										</td>
										<td className="px-2 py-1 whitespace-nowrap">
											{t('diagnostics.durationMs', { durationMs: item.durationMs })}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</>
			)}
		</section>
	);
}
