import { EXTENSION_STATE_EVENTS } from '@/src/extension-state/extension-state-manager';
import type { NotificationChannel, NotificationLevel } from '@/src/schemas/active-notification';
import type { LogLevel } from '@/src/schemas/enums';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * 通知ルール（要件 FR-043、AC-066・AC-067）。副作用のない関数と定数だけを置く。
 *
 * | ログレベル | 通知方式 |
 * |---|---|
 * | DEBUG・INFO | ログのみ |
 * | WARN | 管理画面の警告 |
 * | ERROR | 拡張機能バッジおよび関連画面 |
 * | FATAL | 拡張機能バッジおよび重大警告 |
 */

const NOTIFICATION_CHANNELS_BY_LEVEL: Readonly<Record<LogLevel, readonly NotificationChannel[]>> = {
	DEBUG: [],
	INFO: [],
	WARN: ['ADMIN_WARNING'],
	ERROR: ['BADGE', 'RELATED_SCREEN'],
	FATAL: ['BADGE', 'CRITICAL_ALERT'],
};

/** 同一原因の通知を抑制する期間。最後に通知してからこの期間内の同一原因は通知しない */
export const NOTIFICATION_SUPPRESSION_WINDOW_MS = 10 * 60 * 1000;

/**
 * 保護機能に影響しない通知の表示期間。最後の発生からこの期間が過ぎた通知は取り除く。
 * 保護機能に影響する異常は期間に関係なく原因が解消するまで表示する。
 */
export const NOTIFICATION_RETENTION_MS = 60 * 60 * 1000;

/** 同時に保持する通知の上限。超えた場合は保護機能に影響しない古い通知から取り除く */
export const MAX_ACTIVE_NOTIFICATIONS = 50;

/** 通知管理のログに使うモジュール名 */
export const NOTIFICATIONS_MODULE = 'notifications';

/**
 * 通知の対象にしないログ。
 *
 * - 通知管理自身のログ: 通知の保存失敗を記録したログで再び通知しようとして再帰しないようにする
 * - 拡張機能の状態変更ログ: 状態の原因（異常）は別途、保護機能に影響する異常として通知する。
 *   通知によるバッジ表示（状態変更）で新たな通知を作らないようにする
 */
const isExcludedEntry = (entry: Pick<LogEntry, 'module' | 'event'>): boolean =>
	entry.module === NOTIFICATIONS_MODULE || entry.event === EXTENSION_STATE_EVENTS.changed;

/** ログレベルに対応する通知方式。通知しない場合は空配列 */
export const channelsForLevel = (level: LogLevel): readonly NotificationChannel[] =>
	NOTIFICATION_CHANNELS_BY_LEVEL[level];

/** 通知の対象となるログレベルか */
const isNotificationLevel = (level: LogLevel): level is NotificationLevel =>
	channelsForLevel(level).length > 0;

/** ログを通知の対象にするか。DEBUG・INFO と除外対象のログは通知しない */
export const shouldNotify = (
	entry: Pick<LogEntry, 'level' | 'module' | 'event'>,
): entry is Pick<LogEntry, 'module' | 'event'> & { level: NotificationLevel } =>
	isNotificationLevel(entry.level) && !isExcludedEntry(entry);

/**
 * 同一原因の判定キー。発生モジュール・イベント・エラーコード・ログレベルが同じログを同一原因とみなす。
 * メッセージや ID は発生ごとに変わりうるため含めない。
 */
export const logCauseKey = (
	entry: Pick<LogEntry, 'level' | 'module' | 'event' | 'errorCode'>,
): string => `log:${entry.module}:${entry.event}:${entry.errorCode ?? '-'}:${entry.level}`;

/** 保護機能に影響する異常（拡張機能状態の異常）の判定キー。発生元ごとに1件 */
export const issueCauseKey = (source: string): string => `issue:${source}`;

/** 抑制期間内の同一原因か */
export const isWithinSuppressionWindow = (
	lastNotifiedAt: number,
	now: number,
	windowMs: number = NOTIFICATION_SUPPRESSION_WINDOW_MS,
): boolean => now >= lastNotifiedAt && now - lastNotifiedAt < windowMs;

/** 保護機能に影響しない通知の表示期間が過ぎたか */
export const isExpired = (
	notification: { readonly persistent: boolean; readonly lastOccurredAt: number },
	now: number,
	retentionMs: number = NOTIFICATION_RETENTION_MS,
): boolean => !notification.persistent && now - notification.lastOccurredAt >= retentionMs;
