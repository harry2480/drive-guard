import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { LogInput, Logger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';

/** 必須ログの記録結果。persisted が false の場合、保護対象の削除を許可してはならない */
export type RequiredLogOutcome =
	| { readonly persisted: true; readonly entry: LogEntry }
	| { readonly persisted: false; readonly errorCode: ErrorCode; readonly error: unknown };

/**
 * 保護対象の削除許可に必要なログ（認証、許可発行、許可消費）を記録し、永続化できたかを返す
 * （要件 FR-044、AC-045）。
 *
 * Logger の LogSink（ResilientLogSink）は再保存しても永続化できなかった場合に reject するため、
 * reject を「永続化できなかった」という結果に変換して返す。失敗の通知と緊急ログへの退避は
 * LogSink 側で済んでいる。呼び出し元は persisted が false なら操作を許可しない（Fail Closed）。
 */
export const recordRequiredLog = async (
	logger: Logger,
	input: LogInput,
): Promise<RequiredLogOutcome> => {
	try {
		const entry = await logger.log(input);
		return { persisted: true, entry };
	} catch (error) {
		const normalized = normalizeError(error, { fallbackCode: 'LOG_PERSIST_FAILED' });
		return { persisted: false, errorCode: normalized.code, error };
	}
};
