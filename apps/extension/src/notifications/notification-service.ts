import type { ExtensionIssue } from '@/src/extension-state/derive-extension-state';
import type { ExtensionStateManager } from '@/src/extension-state/extension-state-manager';
import type { LogInput, Logger } from '@/src/logging/logger';
import type { LogSink } from '@/src/logging/log-sink';
import type {
	NotificationCenter,
	NotificationEvent,
} from '@/src/notifications/notification-center';
import type { NotificationStore } from '@/src/notifications/notification-store';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * Service Worker の通知処理（要件 FR-043、AC-066・AC-067）。
 *
 * - Logger の保存先（LogSink）を包み、記録されるログから通知を作る。通知の抑制・失敗に関係なく、
 *   ログは必ず元の保存先に渡す（通知の抑制によってログ記録を停止しない）
 * - 表示中の通知を chrome.storage.session に保存し、拡張機能ページ（管理画面・関連画面）に表示させる
 * - ERROR・FATAL の通知がある間は拡張機能状態に `ERROR_NOTIFICATION` の異常を登録し、バッジで知らせる
 * - 拡張機能状態の異常（保護機能に影響する異常）は原因が解消するまで通知として表示し続ける
 *
 * 処理は1本のキューで直列に行い、保存内容が前後しないようにする。
 * 通知処理自身の失敗は `notifications` モジュールのログに記録する（このログは通知の対象外のため再帰しない）。
 */

export const NOTIFICATION_EVENTS = {
	restoreFailed: 'notifications.restore_failed',
	saveFailed: 'notifications.save_failed',
} as const;

type BadgeIssueTarget = Pick<ExtensionStateManager, 'reportIssue' | 'resolveIssue'>;

export type NotificationService = {
	/** 保存済みの通知を読み込む。Service Worker の起動時に1回呼ぶ。reject しない */
	start(): Promise<void>;
	/** ログから通知を作る。同期的に受け取り、処理はキューで行う */
	handleLogEntry(entry: LogEntry): void;
	/** 拡張機能状態の異常の一覧を反映する（ExtensionStateManager の onIssuesChanged） */
	syncIssues(issues: readonly ExtensionIssue[]): void;
	/** バッジ表示に使う拡張機能状態の管理を接続する。接続前の通知も接続時に反映する */
	connectExtensionState(target: BadgeIssueTarget): void;
	/** キューに積まれた処理がすべて終わるまで待つ */
	whenIdle(): Promise<void>;
	/** 通知処理のログ記録に失敗した累計回数 */
	getLogFailureCount(): number;
};

export type NotificationServiceDependencies = {
	readonly center: NotificationCenter;
	readonly store: NotificationStore;
	/** `notifications` モジュールの Logger */
	readonly logger: Logger;
	/** 通知イベントの受信側（Google Drive 上の重大警告表示などで使う） */
	readonly onNotify?: (event: NotificationEvent) => void;
};

export const createNotificationService = (
	deps: NotificationServiceDependencies,
): NotificationService => {
	const { center, store, logger, onNotify } = deps;
	let queue: Promise<unknown> = Promise.resolve();
	let target: BadgeIssueTarget | null = null;
	/** バッジ用の異常を登録済みか。未接続・未反映の場合は null */
	let badgeReported: boolean | null = null;
	let logFailureCount = 0;

	const enqueue = (task: () => Promise<void>): Promise<void> => {
		const run = queue.then(task, task);
		queue = run.catch(() => undefined);
		return run;
	};

	const safeLog = async (input: LogInput): Promise<void> => {
		try {
			await logger.log(input);
		} catch {
			// ログは緊急ログバッファに保持され、保存失敗は拡張機能状態に反映される。回数だけ残す
			logFailureCount += 1;
		}
	};

	const emit = (events: readonly NotificationEvent[]) => {
		for (const event of events) {
			onNotify?.(event);
		}
	};

	/** 表示期間を過ぎた通知を取り除き、保存とバッジ表示に反映する */
	const publish = async () => {
		center.expire();
		const notifications = center.list();
		try {
			await store.save(notifications);
		} catch (error) {
			await safeLog({
				level: 'WARN',
				category: 'SYSTEM',
				event: NOTIFICATION_EVENTS.saveFailed,
				message: '通知の保存に失敗しました',
				result: 'FAILURE',
				error,
				errorCode: 'STORAGE_WRITE_FAILED',
				context: { count: notifications.length },
			});
		}
		await syncBadge();
	};

	const syncBadge = async () => {
		if (target === null) return;
		const [latest] = center.badgeNotifications();
		const shouldReport = latest !== undefined;
		if (shouldReport === badgeReported) return;
		badgeReported = shouldReport;
		// reportIssue・resolveIssue は reject しない（失敗はログ・状態として記録される）
		if (latest !== undefined) {
			await target.reportIssue({
				source: 'ERROR_NOTIFICATION',
				severity: 'ERROR',
				errorCode: latest.errorCode ?? 'UNKNOWN_ERROR',
				reason: latest.level,
			});
			return;
		}
		await target.resolveIssue('ERROR_NOTIFICATION');
	};

	const start = () =>
		enqueue(async () => {
			try {
				center.restore(await store.load());
			} catch (error) {
				// 読み込めない場合は保存済みの通知を引き継がずに開始し、次の保存で上書きする
				await safeLog({
					level: 'WARN',
					category: 'SYSTEM',
					event: NOTIFICATION_EVENTS.restoreFailed,
					message: '保存済みの通知を読み込めませんでした',
					result: 'FAILURE',
					error,
					errorCode: 'STORAGE_READ_FAILED',
				});
			}
			await publish();
		});

	const handleLogEntry = (entry: LogEntry): void => {
		void enqueue(async () => {
			const decision = center.handleLogEntry(entry);
			if (decision.type === 'IGNORED') return;
			if (decision.type === 'NOTIFIED') emit([decision]);
			await publish();
		});
	};

	const syncIssues = (issues: readonly ExtensionIssue[]): void => {
		// 呼び出し元の配列が後で変わっても影響を受けないように複製する
		const snapshot = [...issues];
		void enqueue(async () => {
			emit(center.syncIssues(snapshot));
			await publish();
		});
	};

	const connectExtensionState = (next: BadgeIssueTarget): void => {
		target = next;
		badgeReported = null;
		void enqueue(syncBadge);
	};

	return {
		start,
		handleLogEntry,
		syncIssues,
		connectExtensionState,
		whenIdle: async () => {
			await queue;
		},
		getLogFailureCount: () => logFailureCount,
	};
};

/**
 * ログの保存先を包み、記録するログを通知処理に渡す LogSink。
 * 通知処理の結果に関係なく、ログは必ず元の保存先に渡す（AC-067）。
 */
export const createNotifyingLogSink = (
	inner: LogSink,
	onEntry: (entry: LogEntry) => void,
): LogSink => ({
	write: async (entry) => {
		try {
			onEntry(entry);
		} finally {
			await inner.write(entry);
		}
	},
});
