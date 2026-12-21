/**
 * Content Script の未処理エラーを Service Worker に報告し、共通 Logger で記録する（要件 FR-032、AC-046）。
 *
 * Content Script は Google Drive のオリジンで動作し、拡張機能の IndexedDB にログを保存できない。
 * そのため捕捉したエラーをサニタイズしてから `ERROR_REPORT` メッセージで送り、
 * Service Worker 側で送信元を検証したうえでログに記録する（要件 11.3）。
 */
import { AppError } from '@/src/errors/app-error';
import { normalizeError } from '@/src/errors/normalize-error';
import {
	type UnhandledErrorReporter,
	UNHANDLED_ERROR_EVENTS,
} from '@/src/logging/global-error-handler';
import type { Logger } from '@/src/logging/logger';
import { sanitizeErrorMessage, sanitizeStackTrace } from '@/src/logging/sanitize';
import { createRootTraceContext, type GenerateId } from '@/src/logging/trace-context';
import {
	FailureResponseSchema,
	MESSAGE_CHANNEL,
	MESSAGE_PROTOCOL_VERSION,
	REQUEST_SCHEMAS,
	type RequestMessage,
	type RequestPayload,
	SUCCESS_RESPONSE_SCHEMAS,
} from '@/src/messaging/message-contract';
import type { MessageHandler } from '@/src/messaging/message-receiver';
import type { MessageTransport } from '@/src/messaging/message-sender';

/** 捕捉した値を、送信できるサニタイズ済みの payload に変換する */
export const toErrorReportPayload = (
	kind: RequestPayload<'ERROR_REPORT'>['kind'],
	error: unknown,
): RequestPayload<'ERROR_REPORT'> => {
	const normalized = normalizeError(error, { fallbackCode: 'UNHANDLED_EXCEPTION' });
	return {
		kind,
		errorCode: normalized.code,
		errorName:
			normalized.name === null ? null : sanitizeErrorMessage(normalized.name).slice(0, 200),
		errorMessage: sanitizeErrorMessage(normalized.message),
		stackTrace: normalized.stack === null ? null : sanitizeStackTrace(normalized.stack),
	};
};

export type ErrorReportSenderDependencies = {
	readonly transport: MessageTransport;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: GenerateId;
};

/**
 * Content Script 用の UnhandledErrorReporter を作る。
 * Service Worker が記録できなかった場合（失敗応答・不正な応答・通信失敗）は reject する。
 */
export const createErrorReportSender =
	({ transport, generateId }: ErrorReportSenderDependencies): UnhandledErrorReporter =>
	async (kind, error) => {
		const parsed = REQUEST_SCHEMAS.ERROR_REPORT.safeParse({
			channel: MESSAGE_CHANNEL,
			version: MESSAGE_PROTOCOL_VERSION,
			type: 'ERROR_REPORT',
			// 未処理エラーは特定の操作に属さないため、報告ごとに識別子と Trace を発行する
			operationId: generateId(),
			trace: createRootTraceContext(generateId),
			payload: toErrorReportPayload(kind, error),
		} satisfies RequestMessage<'ERROR_REPORT'>);
		if (!parsed.success) {
			throw new AppError('LOG_PERSIST_FAILED', 'Invalid error report message');
		}

		const response = await transport(parsed.data);
		const success = SUCCESS_RESPONSE_SCHEMAS.ERROR_REPORT.safeParse(response);
		if (success.success && success.data.payload.recorded) {
			return;
		}
		const failure = FailureResponseSchema.safeParse(response);
		const reason = failure.success ? failure.data.error.reason : 'INVALID_RESPONSE';
		throw new AppError('LOG_PERSIST_FAILED', `Error report was not recorded: ${reason}`);
	};

/** 受信した payload を、Logger が正規化できる値に戻す */
const toReportedError = (payload: RequestPayload<'ERROR_REPORT'>): unknown => {
	if (payload.errorName === null) {
		return payload.errorMessage;
	}
	const error = new Error(payload.errorMessage);
	error.name = payload.errorName;
	// 受信側のスタックトレースではなく、Content Script で捕捉したものを記録する
	Object.defineProperty(error, 'stack', { value: payload.stackTrace ?? undefined });
	return error;
};

/**
 * Service Worker 用の ERROR_REPORT ハンドラーを作る。
 * 送信元の検証は MessageReceiver が行う。ログの保存に失敗した場合は reject する。
 */
export const createErrorReportHandler =
	(logger: Logger): MessageHandler<'ERROR_REPORT'> =>
	async ({ message, sender }) => {
		const { payload } = message;
		await logger.log({
			level: 'ERROR',
			category: 'ERROR',
			event: UNHANDLED_ERROR_EVENTS[payload.kind],
			message:
				payload.kind === 'EXCEPTION'
					? 'Content Script で未処理の例外を捕捉しました'
					: 'Content Script で未処理の Promise Rejection を捕捉しました',
			result: 'FAILURE',
			trace: message.trace,
			error: toReportedError(payload),
			errorCode: payload.errorCode,
			context: { executionContext: 'content-script', kind: payload.kind, tabId: sender.tabId },
		});
		return { recorded: true };
	};
