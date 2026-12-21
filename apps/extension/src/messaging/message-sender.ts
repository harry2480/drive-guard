/**
 * Content Script 側のメッセージ送信処理（要件 14.4、FR-033）。
 *
 * 送信前に要求を契約どおりか検証し、受信した応答も Zod で検証する。
 * 応答の operationId・trace が要求と一致しない場合は不正な応答として扱う。
 * 不正な要求・応答は共通 Logger で記録し、失敗応答を返す（Fail Closed）。
 */
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	createFailureResponse,
	FailureResponseSchema,
	MESSAGE_CHANNEL,
	MESSAGE_PROTOCOL_VERSION,
	type MessageFailureReason,
	type MessageResponse,
	type MessageType,
	REQUEST_SCHEMAS,
	type RequestMessage,
	type RequestPayload,
	SUCCESS_RESPONSE_SCHEMAS,
} from '@/src/messaging/message-contract';
import { toIssuePaths } from '@/src/messaging/parse-message';

/** メッセージを Service Worker に送り、応答を返す。通信の失敗は reject する */
export type MessageTransport = (message: RequestMessage) => Promise<unknown>;

export type MessageSenderDependencies = {
	readonly transport: MessageTransport;
	readonly logger: Logger;
};

export type SendMessageInput<T extends MessageType> = {
	/** 操作識別子。一連の操作で同じ値を使う */
	readonly operationId: string;
	/** 送信側の Trace/Span。受信側はこの値を親として処理を追跡する */
	readonly trace: TraceContext;
	readonly payload: RequestPayload<T>;
};

export type MessageSender = {
	/**
	 * 要求を検証して送信し、検証済みの応答を返す。
	 * 通信の失敗とログの保存失敗は reject する（握りつぶさない）。
	 */
	send<T extends MessageType>(type: T, input: SendMessageInput<T>): Promise<MessageResponse<T>>;
};

const isSameTrace = (a: TraceContext | null, b: TraceContext): boolean =>
	a !== null && a.traceId === b.traceId && a.spanId === b.spanId;

export const createMessageSender = (deps: MessageSenderDependencies): MessageSender => {
	const { transport, logger } = deps;

	const reject = async (
		type: MessageType,
		input: SendMessageInput<MessageType>,
		reason: MessageFailureReason,
		issuePaths: readonly string[],
	) => {
		await logger.log({
			level: 'WARN',
			category: 'SECURITY',
			event: 'messaging.message_rejected',
			message: `メッセージを拒否した（${reason}）`,
			result: 'BLOCKED',
			operationId: input.operationId,
			trace: input.trace,
			context: { reason, messageType: type, issuePaths: [...issuePaths] },
		});
		return createFailureResponse({ operationId: input.operationId, trace: input.trace }, reason);
	};

	const send = async <T extends MessageType>(
		type: T,
		input: SendMessageInput<T>,
	): Promise<MessageResponse<T>> => {
		const request = REQUEST_SCHEMAS[type].safeParse({
			channel: MESSAGE_CHANNEL,
			version: MESSAGE_PROTOCOL_VERSION,
			type,
			operationId: input.operationId,
			trace: input.trace,
			payload: input.payload,
		});
		if (!request.success) {
			return reject(type, input, 'INVALID_PAYLOAD', toIssuePaths(request.error));
		}

		const raw = await transport(request.data as RequestMessage);

		const failure = FailureResponseSchema.safeParse(raw);
		if (failure.success) {
			const { operationId } = failure.data;
			if (operationId !== null && operationId !== input.operationId) {
				return reject(type, input, 'INVALID_RESPONSE', ['operationId']);
			}
			return failure.data;
		}

		const success = SUCCESS_RESPONSE_SCHEMAS[type].safeParse(raw);
		if (!success.success) {
			return reject(type, input, 'INVALID_RESPONSE', toIssuePaths(success.error));
		}
		if (success.data.operationId !== input.operationId) {
			return reject(type, input, 'INVALID_RESPONSE', ['operationId']);
		}
		if (!isSameTrace(success.data.trace, input.trace)) {
			return reject(type, input, 'INVALID_RESPONSE', ['trace']);
		}
		return success.data as MessageResponse<T>;
	};

	return { send };
};
