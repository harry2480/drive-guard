import type { ErrorCode } from '@/src/errors/error-codes';
import { isErrorCode } from '@/src/errors/error-codes';
import type {
	ExtensionIssue,
	ExtensionIssueSource,
} from '@/src/extension-state/derive-extension-state';
import {
	channelsForLevel,
	isExpired,
	issueCauseKey,
	isWithinSuppressionWindow,
	logCauseKey,
	MAX_ACTIVE_NOTIFICATIONS,
	NOTIFICATION_RETENTION_MS,
	NOTIFICATION_SUPPRESSION_WINDOW_MS,
	shouldNotify,
} from '@/src/notifications/notification-policy';
import type { ActiveNotification, NotificationLevel } from '@/src/schemas/active-notification';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * 表示中の通知の管理（要件 FR-043、AC-066・AC-067）。
 *
 * - ログから通知を作る。同一原因が抑制期間内に続いた場合は通知イベントを発行せず、回数だけ数える
 * - 保護機能に影響する異常（拡張機能状態の異常）は、原因が解消して異常が取り除かれるまで表示する
 * - 保護機能に影響しない通知は、最後の発生から表示期間が過ぎたら取り除く
 *
 * chrome API・ストレージに依存せず、時刻と ID は引数で受け取る。
 */

/** 通知イベント。利用者に新たに知らせるべき通知が発生したときに発行する */
export type NotificationEvent = {
	readonly type: 'NOTIFIED';
	readonly notification: ActiveNotification;
};

/** ログを受け取った結果 */
export type NotificationDecision =
	/** 通知の対象外（DEBUG・INFO、除外対象のログ） */
	| { readonly type: 'IGNORED' }
	/** 通知イベントを発行した */
	| NotificationEvent
	/** 同一原因の連続発生として通知を抑制した（ログの記録は継続する） */
	| { readonly type: 'SUPPRESSED'; readonly notification: ActiveNotification };

export type NotificationCenter = {
	handleLogEntry(entry: LogEntry): NotificationDecision;
	/**
	 * 保護機能に影響する異常の一覧を反映する。新しい異常は通知イベントとして返し、
	 * 一覧から消えた異常（原因が解消したもの）の通知を取り除く
	 */
	syncIssues(issues: readonly ExtensionIssue[]): NotificationEvent[];
	/** 保存済みの通知を復元する。保護機能に影響する異常は発生元が再び検知するまで復元しない */
	restore(notifications: readonly ActiveNotification[]): void;
	/** 表示期間が過ぎた通知を取り除き、取り除いた件数を返す */
	expire(): number;
	/** 表示中の通知（新しい順） */
	list(): ActiveNotification[];
	/** 保護機能に影響しない通知のうち、バッジで知らせるもの（新しい順） */
	badgeNotifications(): ActiveNotification[];
};

export type NotificationCenterDependencies = {
	readonly now: () => number;
	readonly generateId: () => string;
	/** 拡張機能状態の異常のうち、保護機能に影響する異常として扱わない発生元 */
	readonly ignoredIssueSources?: readonly ExtensionIssueSource[];
	readonly suppressionWindowMs?: number;
	readonly retentionMs?: number;
	readonly maxNotifications?: number;
};

const ISSUE_MODULE = 'extension-state';

const levelForIssue = (issue: Pick<ExtensionIssue, 'severity'>): NotificationLevel =>
	issue.severity === 'ERROR' ? 'ERROR' : 'WARN';

const toErrorCode = (value: string | null): ErrorCode | null =>
	value !== null && isErrorCode(value) ? value : null;

const newestFirst = (a: ActiveNotification, b: ActiveNotification) =>
	b.lastOccurredAt - a.lastOccurredAt;

export const createNotificationCenter = (
	deps: NotificationCenterDependencies,
): NotificationCenter => {
	const {
		now,
		generateId,
		ignoredIssueSources = [],
		suppressionWindowMs = NOTIFICATION_SUPPRESSION_WINDOW_MS,
		retentionMs = NOTIFICATION_RETENTION_MS,
		maxNotifications = MAX_ACTIVE_NOTIFICATIONS,
	} = deps;
	const active = new Map<string, ActiveNotification>();

	/** 上限を超えた場合は保護機能に影響しない古い通知から取り除く */
	const enforceLimit = () => {
		const removable = [...active.values()]
			.filter((notification) => !notification.persistent)
			.sort((a, b) => a.lastOccurredAt - b.lastOccurredAt);
		while (active.size > maxNotifications) {
			const oldest = removable.shift();
			if (oldest === undefined) return;
			active.delete(oldest.causeKey);
		}
	};

	const handleLogEntry = (entry: LogEntry): NotificationDecision => {
		if (!shouldNotify(entry)) {
			return { type: 'IGNORED' };
		}
		const at = now();
		const causeKey = logCauseKey(entry);
		const existing = active.get(causeKey);
		if (existing !== undefined && !isExpired(existing, at, retentionMs)) {
			if (isWithinSuppressionWindow(existing.lastNotifiedAt, at, suppressionWindowMs)) {
				const suppressed: ActiveNotification = {
					...existing,
					message: entry.message,
					lastOccurredAt: at,
					occurrenceCount: existing.occurrenceCount + 1,
					suppressedCount: existing.suppressedCount + 1,
				};
				active.set(causeKey, suppressed);
				return { type: 'SUPPRESSED', notification: suppressed };
			}
			const renotified: ActiveNotification = {
				...existing,
				message: entry.message,
				lastOccurredAt: at,
				lastNotifiedAt: at,
				occurrenceCount: existing.occurrenceCount + 1,
			};
			active.set(causeKey, renotified);
			return { type: 'NOTIFIED', notification: renotified };
		}
		const created: ActiveNotification = {
			id: generateId(),
			causeKey,
			level: entry.level,
			channels: [...channelsForLevel(entry.level)],
			persistent: false,
			module: entry.module,
			event: entry.event,
			errorCode: toErrorCode(entry.errorCode),
			message: entry.message,
			firstOccurredAt: at,
			lastOccurredAt: at,
			lastNotifiedAt: at,
			occurrenceCount: 1,
			suppressedCount: 0,
		};
		active.set(causeKey, created);
		enforceLimit();
		return { type: 'NOTIFIED', notification: created };
	};

	const syncIssues = (issues: readonly ExtensionIssue[]): NotificationEvent[] => {
		const at = now();
		const relevant = issues.filter((issue) => !ignoredIssueSources.includes(issue.source));
		const currentKeys = new Set(relevant.map((issue) => issueCauseKey(issue.source)));
		// 原因が解消した（一覧から消えた）異常の通知を取り除く
		for (const notification of [...active.values()]) {
			if (notification.persistent && !currentKeys.has(notification.causeKey)) {
				active.delete(notification.causeKey);
			}
		}
		const events: NotificationEvent[] = [];
		for (const issue of relevant) {
			const causeKey = issueCauseKey(issue.source);
			const level = levelForIssue(issue);
			const existing = active.get(causeKey);
			// 同じ発生元・同じ重大度・同じエラーコードの異常は同一原因として表示を維持し、再通知しない
			if (
				existing !== undefined &&
				existing.level === level &&
				existing.errorCode === issue.errorCode
			) {
				continue;
			}
			const notification: ActiveNotification = {
				id: generateId(),
				causeKey,
				level,
				channels: [...channelsForLevel(level)],
				persistent: true,
				module: ISSUE_MODULE,
				event: `extension_state.issue.${issue.source.toLowerCase()}`,
				errorCode: issue.errorCode,
				message: null,
				firstOccurredAt: existing?.firstOccurredAt ?? at,
				lastOccurredAt: at,
				lastNotifiedAt: at,
				occurrenceCount: (existing?.occurrenceCount ?? 0) + 1,
				suppressedCount: existing?.suppressedCount ?? 0,
			};
			active.set(causeKey, notification);
			events.push({ type: 'NOTIFIED', notification });
		}
		enforceLimit();
		return events;
	};

	const restore = (notifications: readonly ActiveNotification[]) => {
		for (const notification of notifications) {
			if (notification.persistent || active.has(notification.causeKey)) continue;
			active.set(notification.causeKey, notification);
		}
		enforceLimit();
	};

	const expire = (): number => {
		const at = now();
		let removed = 0;
		for (const notification of [...active.values()]) {
			if (isExpired(notification, at, retentionMs)) {
				active.delete(notification.causeKey);
				removed += 1;
			}
		}
		return removed;
	};

	const list = () => [...active.values()].sort(newestFirst);

	return {
		handleLogEntry,
		syncIssues,
		restore,
		expire,
		list,
		badgeNotifications: () =>
			list().filter(
				(notification) => !notification.persistent && notification.channels.includes('BADGE'),
			),
	};
};
