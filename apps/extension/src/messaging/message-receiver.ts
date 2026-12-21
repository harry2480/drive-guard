/**
 * Service Worker 側のメッセージ受信処理（要件 14.4、FR-025、FR-033）。
 *
 * 送信元 → 封筒 → 種別 → payload の順に検証し、すべて通過したメッセージだけを種別ごとのハンドラーに渡す。
 * 拒否・失敗したメッセージは共通 Logger で記録し、失敗応答を返す（Fail Closed）。
 * ハンドラーの応答も契約どおりか検証し、要求の operationId・trace をそのまま応答に載せて伝搬する。
 */
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import {
	createFailureResponse,
	type FailureResponse,
	MESSAGE_CONTRACTS,
	type MessageFailureReason,
	type MessageResponse,
	type MessageType,
	type RequestMessage,
	type ResponsePayload,
} from '@/src/messaging/message-contract';
import {
	extractCorrelation,
	type MessageCorrelation,
	parseRequestMessage,
	toIssuePaths,
} from '@/src/messaging/parse-message';
import {
	type SenderVerificationPolicy,
	type VerifiedSender,
	verifySender,
} from '@/src/messaging/verify-sender';

export type MessageHandlerInput<T extends MessageType> = {
	/** 検証済みのメッセージ */
	readonly message: RequestMessage<T>;
	/** 検証済みの送信元。タブ・ドキュメントはメッセージ本文ではなくこの値を使う */
	readonly sender: VerifiedSender;
};

export type MessageHandler<T extends MessageType> = (
	input: MessageHandlerInput<T>,
) => Promise<ResponsePayload<T>>;

/** 種別ごとのハンドラー。ハンドラーがない種別は受け付けない */
export type MessageHandlers = { readonly [T in MessageType]?: MessageHandler<T> };

export type MessageReceiverDependencies = {
	readonly policy: SenderVerificationPolicy;
	readonly logger: Logger;
	readonly handlers: MessageHandlers;
};

export type MessageReceiver = {
	/**
	 * 受信したメッセージを検証して処理し、応答を返す。
	 * ログの保存に失敗した場合は reject する（握りつぶさない）。
	 */
	handle(message: unknown, sender: unknown): Promise<MessageResponse>;
};

type RejectionDetails = {
	readonly reason: MessageFailureReason;
	readonly correlation: MessageCorrelation;
	readonly type: MessageType | null;
	readonly sender: VerifiedSender | null;
	readonly issuePaths?: readonly string[];
	readonly error?: unknown;
};

export const createMessageReceiver = (deps: MessageReceiverDependencies): MessageReceiver => {
	const { policy, logger, handlers } = deps;

	/** 拒否・失敗を記録し、失敗応答を返す */
	const reject = async (details: RejectionDetails): Promise<FailureResponse> => {
		const { reason, correlation, type, sender, issuePaths, error } = details;
		const isHandlerError = error !== undefined;
		const errorCode = isHandlerError ? normalizeError(error).code : null;
		await logger.log({
			level: isHandlerError ? 'ERROR' : 'WARN',
			category: isHandlerError ? 'ERROR' : 'SECURITY',
			event: isHandlerError ? 'messaging.message_failed' : 'messaging.message_rejected',
			message: isHandlerError
				? `メッセージの処理に失敗した（${reason}）`
				: `メッセージを拒否した（${reason}）`,
			result: isHandlerError ? 'FAILURE' : 'BLOCKED',
			operationId: correlation.operationId,
			trace: correlation.trace,
			error,
			context: {
				reason,
				messageType: type,
				tabId: sender?.tabId ?? null,
				issuePaths: [...(issuePaths ?? [])],
			},
		});
		return createFailureResponse(correlation, reason, errorCode);
	};

	const dispatch = async <T extends MessageType>(
		message: RequestMessage<T>,
		sender: VerifiedSender,
	): Promise<MessageResponse> => {
		const type = message.type as T;
		const correlation = { operationId: message.operationId, trace: message.trace };
		const handler = handlers[type] as MessageHandler<T> | undefined;
		if (handler === undefined) {
			return reject({ reason: 'UNKNOWN_TYPE', correlation, type, sender });
		}

		let payload: unknown;
		try {
			payload = await handler({ message, sender });
		} catch (error) {
			return reject({ reason: 'HANDLER_FAILED', correlation, type, sender, error });
		}

		const parsed = MESSAGE_CONTRACTS[type].response.safeParse(payload);
		if (!parsed.success) {
			return reject({
				reason: 'INVALID_RESPONSE',
				correlation,
				type,
				sender,
				issuePaths: toIssuePaths(parsed.error),
			});
		}
		return {
			ok: true,
			type,
			operationId: message.operationId,
			trace: message.trace,
			payload: parsed.data,
		} as MessageResponse;
	};

	const handle = async (rawMessage: unknown, rawSender: unknown): Promise<MessageResponse> => {
		const verified = verifySender(rawSender, policy);
		if (!verified.ok) {
			return reject({
				reason: verified.reason,
				correlation: extractCorrelation(rawMessage),
				type: null,
				sender: null,
			});
		}

		const parsed = parseRequestMessage(rawMessage);
		if (!parsed.ok) {
			return reject({
				reason: parsed.reason,
				correlation: extractCorrelation(rawMessage),
				type: parsed.type,
				sender: verified.sender,
				issuePaths: parsed.issuePaths,
			});
		}

		return dispatch(parsed.message, verified.sender);
	};

	return { handle };
};
