import { AppError } from '@/src/errors/app-error';
import {
	type ActiveNotification,
	ActiveNotificationListSchema,
} from '@/src/schemas/active-notification';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';

/**
 * 表示中の通知の保存先（chrome.storage.session）。
 *
 * Service Worker の通知管理が書き込み、拡張機能ページが読み込んで表示する。
 * 読み込んだ値は Zod で検証し、形式が不正な場合は reject する。
 */

/** chrome.storage.session に保存するキー */
export const ACTIVE_NOTIFICATIONS_KEY = 'activeNotifications';

export type NotificationStore = {
	/** 保存済みの通知を返す。未保存の場合は空配列 */
	load(): Promise<ActiveNotification[]>;
	save(notifications: readonly ActiveNotification[]): Promise<void>;
};

export const createNotificationStore = (storage: KeyValueStorage): NotificationStore => ({
	load: async () => {
		const raw = (await storage.get([ACTIVE_NOTIFICATIONS_KEY]))[ACTIVE_NOTIFICATIONS_KEY];
		if (raw === undefined) {
			return [];
		}
		const parsed = ActiveNotificationListSchema.safeParse(raw);
		if (!parsed.success) {
			// 値には任意の文字列が含まれうるため、不正なフィールド名だけを含める
			const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
			throw new AppError(
				'STORAGE_READ_FAILED',
				`Invalid ${ACTIVE_NOTIFICATIONS_KEY}: ${paths.join(', ')}`,
			);
		}
		return parsed.data;
	},
	save: async (notifications) => {
		const parsed = ActiveNotificationListSchema.safeParse(notifications);
		if (!parsed.success) {
			throw new AppError('STORAGE_WRITE_FAILED', `Invalid ${ACTIVE_NOTIFICATIONS_KEY}`);
		}
		await storage.set({ [ACTIVE_NOTIFICATIONS_KEY]: parsed.data });
	},
});

/** `chrome.storage.session.onChanged` のうち変更の購読に使う操作（単体テストではフェイクに差し替える） */
export type StorageChangeEvent = {
	addListener(listener: (changes: Record<string, unknown>) => void): void;
	removeListener(listener: (changes: Record<string, unknown>) => void): void;
};

/** 通知の保存内容が変わったときに listener を呼ぶ。戻り値で購読を解除する */
export const subscribeNotificationChanges = (
	event: StorageChangeEvent,
	listener: () => void,
): (() => void) => {
	const handler = (changes: Record<string, unknown>) => {
		if (Object.hasOwn(changes, ACTIVE_NOTIFICATIONS_KEY)) {
			listener();
		}
	};
	event.addListener(handler);
	return () => event.removeListener(handler);
};
