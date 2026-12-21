import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import { createLogger, type Logger } from '@/src/logging/logger';

export type PersistentLoggerOptions = {
	/** ログを出力するモジュール名 */
	readonly module: string;
	/** 拡張機能のバージョン（manifest の version） */
	readonly extensionVersion: string;
	/** ログ用データベース。省略時は既定のデータベースを使う */
	readonly database?: LogDatabase;
};

/**
 * IndexedDB に永続保存する共通 Logger を作る（要件 FR-035）。
 * 拡張機能のオリジンで動作する Service Worker・拡張機能ページで使う。
 * Content Script はページのオリジンで動作するため使わない（Service Worker に報告する）。
 */
export const createPersistentLogger = (options: PersistentLoggerOptions): Logger =>
	createLogger({
		module: options.module,
		sink: new IndexedDbLogStore(options.database ?? createLogDatabase()),
		extensionVersion: options.extensionVersion,
		now: () => Date.now(),
		generateId: () => crypto.randomUUID(),
	});
