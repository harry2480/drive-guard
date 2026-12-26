/**
 * `runtime.sendMessage`・`runtime.onMessage` の薄いラッパー（要件 14.4）。
 *
 * chrome API は引数で受け取り、単体テストではフェイクに差し替える。
 * Service Worker から Content Script への要求は `selection-read-contract.ts` で扱う。
 */
import { normalizeError } from '@/src/errors/normalize-error';
import { createFailureResponse, type RequestMessage } from '@/src/messaging/message-contract';
import type { MessageReceiver } from '@/src/messaging/message-receiver';
import type { MessageTransport } from '@/src/messaging/message-sender';
import { extractCorrelation } from '@/src/messaging/parse-message';

type RuntimeMessageListener = (
	message: unknown,
	sender: unknown,
	sendResponse: (response: unknown) => void,
) => boolean;

/** `browser.runtime` のうち送信に使う部分 */
export type RuntimeSendPort = {
	sendMessage(message: RequestMessage): Promise<unknown>;
};

/** `browser.runtime` のうち受信に使う部分 */
export type RuntimeListenPort = {
	readonly onMessage: {
		addListener(listener: RuntimeMessageListener): void;
		removeListener(listener: RuntimeMessageListener): void;
	};
};

/** Content Script から Service Worker へ送る MessageTransport を作る */
export const createRuntimeTransport =
	(runtime: RuntimeSendPort): MessageTransport =>
	(message) =>
		runtime.sendMessage(message);

/**
 * Service Worker で受信を開始する。戻り値の関数で受信を停止する。
 *
 * 受信処理が reject した場合（ログの保存失敗等）も失敗応答を返して送信側を待たせず、
 * エラーは onUnexpectedError に渡す（握りつぶさない）。
 */
export const listenForMessages = (
	runtime: RuntimeListenPort,
	receiver: MessageReceiver,
	onUnexpectedError: (error: unknown) => void,
): (() => void) => {
	const listener: RuntimeMessageListener = (message, sender, sendResponse) => {
		receiver.handle(message, sender).then(sendResponse, (error: unknown) => {
			sendResponse(
				createFailureResponse(
					extractCorrelation(message),
					'HANDLER_FAILED',
					normalizeError(error).code,
				),
			);
			onUnexpectedError(error);
		});
		// 非同期に sendResponse を呼ぶため true を返す
		return true;
	};
	runtime.onMessage.addListener(listener);
	return () => runtime.onMessage.removeListener(listener);
};
