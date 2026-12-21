import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { getErrorMessage } from '@/src/errors/error-messages';
import type { MessageKey } from '@/src/i18n/messages';
import type { ActiveNotification, NotificationLevel } from '@/src/schemas/active-notification';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import { useEffect, useState } from 'react';

/** 表示中の通知の取得元。本番は chrome.storage.session、テストではフェイクに差し替える */
export type NotificationSource = {
	load(): Promise<readonly ActiveNotification[]>;
	/** 保存内容が変わったときに listener を呼ぶ。戻り値で購読を解除する */
	subscribe(listener: () => void): () => void;
};

type NotificationPanelProps = {
	source: NotificationSource;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

type LoadState =
	| { status: 'loading' }
	| { status: 'ready'; notifications: readonly ActiveNotification[] }
	| { status: 'failed' };

/** ログレベルごとの見出し・記号・配色。色だけに頼らず見出しと記号でも区別する */
const LEVEL_STYLES: Record<
	NotificationLevel,
	{ titleKey: MessageKey; icon: string; role: 'alert' | 'status'; className: string }
> = {
	FATAL: {
		titleKey: 'notifications.level.fatal',
		icon: '‼',
		role: 'alert',
		className:
			'border-2 border-red-800 bg-red-100 text-red-950 dark:border-red-300 dark:bg-red-950 dark:text-red-50',
	},
	ERROR: {
		titleKey: 'notifications.level.error',
		icon: '✕',
		role: 'alert',
		className:
			'border border-red-700 bg-red-50 text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100',
	},
	WARN: {
		titleKey: 'notifications.level.warn',
		icon: '!',
		role: 'status',
		className:
			'border border-amber-700 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100',
	},
};

function NotificationItem({
	notification,
	timeZone,
}: {
	notification: ActiveNotification;
	timeZone: string | undefined;
}) {
	const { locale, t } = useI18n();
	const style = LEVEL_STYLES[notification.level];
	return (
		<li
			role={style.role}
			data-level={notification.level}
			className={`flex flex-col gap-1 rounded p-3 ${style.className}`}
		>
			<p className="flex items-center gap-1 font-bold">
				<span aria-hidden="true">{style.icon}</span>
				{t(style.titleKey)}
			</p>
			{notification.errorCode !== null && <p>{getErrorMessage(notification.errorCode, locale)}</p>}
			{notification.message !== null && <p>{notification.message}</p>}
			{notification.persistent && <p className="font-medium">{t('notifications.persistent')}</p>}
			<p className="text-xs">
				{t('notifications.occurrences', {
					count: String(notification.occurrenceCount),
					suppressed: String(notification.suppressedCount),
				})}
			</p>
			<p className="text-xs">
				{t('notifications.lastOccurredAt')}:{' '}
				{formatTimestamp(new Date(notification.lastOccurredAt).toISOString(), locale, timeZone)}
			</p>
			{notification.errorCode !== null && (
				<p className="text-xs">
					{t('error.codeLabel')}:{' '}
					<code className="font-mono select-all">{notification.errorCode}</code>
				</p>
			)}
		</li>
	);
}

/**
 * エラー・警告の表示（UI-016、要件 FR-043・AC-066）。
 *
 * WARN は管理画面の警告、ERROR は関連画面のエラー、FATAL は重大警告として表示する。
 * 同一原因の通知は1件にまとめ、発生回数と抑制した回数を添える（AC-067）。
 * 保護機能に影響する異常は原因が解消するまで表示する。
 */
export function NotificationPanel({ source, timeZone }: NotificationPanelProps) {
	const { t } = useI18n();
	const [state, setState] = useState<LoadState>({ status: 'loading' });

	useEffect(() => {
		let active = true;
		let latestRequest = 0;
		const load = () => {
			const request = ++latestRequest;
			source.load().then(
				(notifications) => {
					if (active && request === latestRequest) {
						setState({ status: 'ready', notifications });
					}
				},
				(error: unknown) => {
					if (active && request === latestRequest) setState({ status: 'failed' });
					// 通知の保存先を読めない場合はログの保存先も使えない可能性があるため、コンソールに残す
					console.error('[STORAGE_READ_FAILED] 通知を読み込めませんでした', error);
				},
			);
		};
		const unsubscribe = source.subscribe(load);
		load();
		return () => {
			active = false;
			unsubscribe();
		};
	}, [source]);

	return (
		<section aria-labelledby="notifications-title" className="mt-4 flex flex-col gap-2">
			<h2 id="notifications-title" className="font-bold">
				{t('notifications.title')}
			</h2>
			{state.status === 'loading' && <p role="status">{t('notifications.loading')}</p>}
			{state.status === 'failed' && (
				<ErrorNotice code="STORAGE_READ_FAILED" detail={t('notifications.loadFailed')} />
			)}
			{state.status === 'ready' &&
				(state.notifications.length === 0 ? (
					<p className="text-gray-600 dark:text-gray-400">{t('notifications.empty')}</p>
				) : (
					<ul className="flex flex-col gap-2">
						{state.notifications.map((notification) => (
							<NotificationItem
								key={notification.causeKey}
								notification={notification}
								timeZone={timeZone}
							/>
						))}
					</ul>
				))}
		</section>
	);
}
