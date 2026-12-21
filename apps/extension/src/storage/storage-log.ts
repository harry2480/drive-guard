import type { AppError } from '@/src/errors/app-error';
import type { LogContext } from '@/src/logging/log-context';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { LogLevel } from '@/src/schemas/enums';
import { StorageIntegrityError, toStorageError } from '@/src/storage/storage-errors';

/**
 * ストレージ処理の実行ログ（要件 FR-031）。
 *
 * 保存内容の生データは記録せず、対象（キー名・テーブル名）と件数だけをコンテキストに残す。
 * このモジュールは構造化ログ自体の保存先（LogSink）を経由しないため、
 * Logger 自身の通常の書き込みを再帰的に記録することはない。
 */

/** ストレージ処理のログイベント名 */
export const STORAGE_EVENTS = {
	initialize: 'storage.initialize',
	settingsRead: 'storage.settings_read',
	settingsWrite: 'storage.settings_write',
	dataRead: 'storage.data_read',
	dataWrite: 'storage.data_write',
	dataDelete: 'storage.data_delete',
	transaction: 'storage.transaction',
	migration: 'storage.migration',
	quotaExceeded: 'storage.quota_exceeded',
	integrityError: 'storage.integrity_error',
} as const;
export type StorageEvent = (typeof STORAGE_EVENTS)[keyof typeof STORAGE_EVENTS];

export type StorageOperation = {
	readonly event: StorageEvent;
	readonly message: string;
	/** 成功時のログレベル。読み込みは DEBUG、書き込みは INFO を基本とする */
	readonly level: LogLevel;
	/** 失敗時に原因のコードを特定できない場合に使うコード */
	readonly failureCode: 'STORAGE_READ_FAILED' | 'STORAGE_WRITE_FAILED' | 'MIGRATION_FAILED';
	readonly context?: LogContext;
	readonly trace?: TraceContext | null;
};

/** 失敗の種類に応じてイベントを分ける。容量不足・整合性エラー・移行失敗は専用のイベントで記録する */
const failureEvent = (operation: StorageOperation, error: AppError): StorageEvent => {
	if (error instanceof StorageIntegrityError) return STORAGE_EVENTS.integrityError;
	if (error.code === 'STORAGE_QUOTA_EXCEEDED') return STORAGE_EVENTS.quotaExceeded;
	if (error.code === 'MIGRATION_FAILED') return STORAGE_EVENTS.migration;
	return operation.event;
};

export type StorageLog = {
	/**
	 * 処理を実行し、成功・失敗をログに記録する。
	 * 失敗した場合は AppError に変換して reject する（握りつぶさない）。
	 * `describe` で成功結果からコンテキスト（件数など）を追加できる。
	 */
	run<T>(
		operation: StorageOperation,
		task: () => Promise<T>,
		describe?: (result: T) => LogContext,
	): Promise<T>;
	readonly logger: Logger;
};

export const createStorageLog = (logger: Logger): StorageLog => {
	const run = async <T>(
		operation: StorageOperation,
		task: () => Promise<T>,
		describe?: (result: T) => LogContext,
	): Promise<T> => {
		let result: T;
		try {
			result = await task();
		} catch (caught) {
			const error = toStorageError(caught, operation.failureCode);
			await logger.log({
				level: 'ERROR',
				category: 'STORAGE',
				event: failureEvent(operation, error),
				message: `${operation.message}に失敗しました`,
				result: 'FAILURE',
				trace: operation.trace,
				error,
				context: {
					...operation.context,
					storageEvent: operation.event,
					...(error instanceof StorageIntegrityError ? { issuePaths: error.issuePaths } : {}),
				},
			});
			throw error;
		}
		await logger.log({
			level: operation.level,
			category: 'STORAGE',
			event: operation.event,
			message: `${operation.message}に成功しました`,
			result: 'SUCCESS',
			trace: operation.trace,
			context: { ...operation.context, ...describe?.(result) },
		});
		return result;
	};
	return { run, logger };
};
