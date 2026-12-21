import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { TextField } from '@/src/components/text-field';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { LogTimestampRange } from '@/src/logging/indexed-db-log-deleter';
import type { LogDeletionResult, LogDeletionService } from '@/src/operations/log-deletion';
import type { SettingsChangeAuthorization } from '@/src/operations/settings-change-gate';
import type { SettingsChangeScope } from '@/src/protection/evaluate-settings-change';
import { getLocalTimeZone } from '@/src/utils/format-timestamp';
import { localDateTimeToUtc } from '@/src/utils/local-datetime';
import { useState } from 'react';

const STORAGE_WRITE_FAILED: ErrorCode = 'STORAGE_WRITE_FAILED';

/**
 * 追加認証（UI-003）を行い、ログ削除に使う認証許可を返す。認証を取り消した場合は null。
 * 認証画面との接続は呼び出し側で行う。
 */
export type RequestLogDeletionAuthorization = (
	scope: SettingsChangeScope,
) => Promise<SettingsChangeAuthorization | null>;

type DeletionState =
	| { readonly status: 'idle' }
	| { readonly status: 'confirming'; readonly range: LogTimestampRange }
	| { readonly status: 'running' }
	| { readonly status: 'done'; readonly count: number }
	| { readonly status: 'auth_required' }
	| { readonly status: 'rejected'; readonly errorCode: ErrorCode }
	| { readonly status: 'failed' };

type LogDeletionPanelProps = {
	deleter: Pick<LogDeletionService, 'deleteLogs'>;
	/** 追加認証の要求。省略時は認証が必要な旨だけを表示し、削除しない */
	requestAuthorization?: RequestLogDeletionAuthorization;
	/** 削除した後に呼ぶ。一覧の再読み込みに使う */
	onDeleted?: () => void;
	/** 表示に使うタイムゾーン名。入力はブラウザのローカル時刻として解釈する */
	timeZone?: string;
};

/** 入力欄の値を削除対象期間に変換する。不正な場合は undefined */
const toRange = (from: string, to: string): LogTimestampRange | undefined => {
	const fromUtc = from === '' ? null : localDateTimeToUtc(from, 'start');
	const toUtc = to === '' ? null : localDateTimeToUtc(to, 'end');
	if (fromUtc === undefined || toUtc === undefined) return undefined;
	if (fromUtc !== null && toUtc !== null && fromUtc > toUtc) return undefined;
	return { from: fromUtc, to: toUtc };
};

/**
 * ログの手動削除操作（要件 FR-042、AC-064）。
 *
 * 期間を指定し、確認のうえで削除を要求する。削除には追加認証が必要で、認証許可がない要求は
 * 削除処理側で拒否される（auth_required）。結果の記録は削除処理側の Logger で行う。
 */
export function LogDeletionPanel({
	deleter,
	requestAuthorization,
	onDeleted,
	timeZone,
}: LogDeletionPanelProps) {
	const { t } = useI18n();
	const [from, setFrom] = useState('');
	const [to, setTo] = useState('');
	const [invalid, setInvalid] = useState(false);
	const [state, setState] = useState<DeletionState>({ status: 'idle' });

	const confirm = () => {
		const range = toRange(from, to);
		if (range === undefined) {
			setInvalid(true);
			return;
		}
		setInvalid(false);
		setState({ status: 'confirming', range });
	};

	const apply = (result: LogDeletionResult) => {
		switch (result.status) {
			case 'deleted':
				setState({ status: 'done', count: result.deletedCount });
				onDeleted?.();
				return;
			case 'auth_required':
				setState({ status: 'auth_required' });
				return;
			case 'rejected':
				setState({ status: 'rejected', errorCode: result.errorCode });
				return;
		}
	};

	const run = async (range: LogTimestampRange) => {
		setState({ status: 'running' });
		try {
			const first = await deleter.deleteLogs({ range, authorization: null });
			if (first.status !== 'auth_required' || requestAuthorization === undefined) {
				apply(first);
				return;
			}
			const authorization = await requestAuthorization(first.scope);
			if (authorization === null) {
				apply(first);
				return;
			}
			apply(await deleter.deleteLogs({ range, authorization }));
		} catch (error) {
			// 失敗は削除処理で記録済み。画面にはエラーコード付きで表示する
			console.error(`[${STORAGE_WRITE_FAILED}] ログを削除できませんでした`, error);
			setState({ status: 'failed' });
		}
	};

	const running = state.status === 'running';
	const confirming = state.status === 'confirming';

	return (
		<section aria-labelledby="log-delete-title" className="mt-4 flex flex-col gap-4">
			<div>
				<h2 id="log-delete-title" className="font-bold">
					{t('logs.delete.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('logs.delete.description')}</p>
				<p className="text-xs text-gray-600 dark:text-gray-400">
					{t('logs.delete.dateDescription', { timeZone: timeZone ?? getLocalTimeZone() })}
				</p>
			</div>

			<div className="flex flex-wrap gap-4">
				<TextField
					label={t('logs.delete.from')}
					type="datetime-local"
					step={1}
					value={from}
					disabled={running || confirming}
					onChange={setFrom}
				/>
				<TextField
					label={t('logs.delete.to')}
					type="datetime-local"
					step={1}
					value={to}
					disabled={running || confirming}
					onChange={setTo}
				/>
			</div>

			{invalid && <p role="alert">{t('logs.delete.invalidRange')}</p>}

			{state.status === 'confirming' ? (
				<div className="flex flex-col gap-2">
					<p role="alert">
						{state.range.from === null && state.range.to === null
							? t('logs.delete.confirmAll')
							: t('logs.delete.confirm')}
					</p>
					<div className="flex flex-wrap gap-2">
						<Button variant="danger" onClick={() => void run(state.range)}>
							{t('logs.delete.execute')}
						</Button>
						<Button variant="secondary" onClick={() => setState({ status: 'idle' })}>
							{t('logs.delete.cancel')}
						</Button>
					</div>
				</div>
			) : (
				<div>
					<Button variant="danger" disabled={running} onClick={confirm}>
						{t('logs.delete.submit')}
					</Button>
				</div>
			)}

			<p role="status" className="min-h-5">
				{running && t('logs.delete.running')}
				{state.status === 'done' && t('logs.delete.done', { count: state.count })}
				{state.status === 'auth_required' && t('logs.delete.authRequired')}
			</p>

			{state.status === 'rejected' && (
				<ErrorNotice code={state.errorCode} detail={t('logs.delete.rejected')} />
			)}
			{state.status === 'failed' && (
				<ErrorNotice code={STORAGE_WRITE_FAILED} detail={t('logs.delete.failed')} />
			)}
		</section>
	);
}
