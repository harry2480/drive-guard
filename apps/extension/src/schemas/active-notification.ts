import { z } from 'zod';
import { type ErrorCode, isErrorCode } from '@/src/errors/error-codes';
import { IdentifierSchema, UuidSchema } from '@/src/schemas/common';

/**
 * 利用者への通知（要件 FR-043）。
 *
 * Service Worker の通知管理が chrome.storage.session に保存し、拡張機能ページが読み込んで表示する。
 * chrome.storage.session は既定で拡張機能ページと Service Worker からしか読めず、
 * ブラウザの終了時に消える。外部へは送信しない。
 */

/** 通知方式（要件 FR-043） */
export const NOTIFICATION_CHANNELS = [
	/** 管理画面（拡張機能ページ）の警告 */
	'ADMIN_WARNING',
	/** 拡張機能バッジ */
	'BADGE',
	/** 関連画面（拡張機能ページのエラー・警告表示） */
	'RELATED_SCREEN',
	/** 重大警告 */
	'CRITICAL_ALERT',
] as const;
export const NotificationChannelSchema = z.enum(NOTIFICATION_CHANNELS);
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

/** 通知の対象になるログレベル。DEBUG・INFO はログのみで通知しない */
export const NOTIFICATION_LEVELS = ['WARN', 'ERROR', 'FATAL'] as const;
export const NotificationLevelSchema = z.enum(NOTIFICATION_LEVELS);
export type NotificationLevel = z.infer<typeof NotificationLevelSchema>;

const ErrorCodeSchema = z.custom<ErrorCode>(isErrorCode);

/** エポックミリ秒 */
const EpochMillisSchema = z.int().nonnegative();

export const ActiveNotificationSchema = z.strictObject({
	id: UuidSchema,
	/** 同一原因の判定に使うキー */
	causeKey: IdentifierSchema,
	level: NotificationLevelSchema,
	channels: z.array(NotificationChannelSchema),
	/**
	 * 保護機能に影響する異常か。true の場合は原因が解消するまで表示を維持し、
	 * 時間の経過では取り除かない（要件 FR-043）
	 */
	persistent: z.boolean(),
	module: IdentifierSchema,
	event: IdentifierSchema,
	errorCode: ErrorCodeSchema.nullable(),
	/** サニタイズ済みのログメッセージ。異常状態から作った通知では null */
	message: z.string().nullable(),
	firstOccurredAt: EpochMillisSchema,
	lastOccurredAt: EpochMillisSchema,
	/** 最後に通知イベントを発行した時刻 */
	lastNotifiedAt: EpochMillisSchema,
	/** 同一原因で発生した回数（抑制した分を含む） */
	occurrenceCount: z.int().positive(),
	/** 同一原因の連続発生として通知を抑制した回数 */
	suppressedCount: z.int().nonnegative(),
});
export type ActiveNotification = z.infer<typeof ActiveNotificationSchema>;

export const ActiveNotificationListSchema = z.array(ActiveNotificationSchema);
