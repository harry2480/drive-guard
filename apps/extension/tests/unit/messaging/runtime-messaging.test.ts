import { AppError } from '@/src/errors/app-error';
import type { MessageReceiver } from '@/src/messaging/message-receiver';
import {
	createRuntimeTransport,
	listenForMessages,
	type RuntimeListenPort,
	type RuntimeSendPort,
} from '@/src/messaging/runtime-messaging';
import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { evaluateMessage, OPERATION_ID, TRACE, validSender } from './fixtures';

type Listener = Parameters<RuntimeListenPort['onMessage']['addListener']>[0];

/** runtime.onMessage を模したフェイク */
const createFakeRuntime = () => {
	const listeners = new Set<Listener>();
	const runtime: RuntimeListenPort = {
		onMessage: {
			addListener: (listener) => listeners.add(listener),
			removeListener: (listener) => listeners.delete(listener),
		},
	};
	/** メッセージを配送し、sendResponse に渡された応答を返す */
	const dispatch = (message: unknown, sender: unknown) =>
		new Promise<{ keepChannelOpen: boolean[]; response: unknown }>((resolve) => {
			const keepChannelOpen: boolean[] = [];
			for (const listener of listeners) {
				keepChannelOpen.push(
					listener(message, sender, (response) => resolve({ keepChannelOpen, response })),
				);
			}
		});
	return { runtime, listeners, dispatch };
};

describe('runtime-messaging', () => {
	it('browser.runtime をそのまま渡せる型である', () => {
		const sendPort: RuntimeSendPort = fakeBrowser.runtime;
		const listenPort: RuntimeListenPort = fakeBrowser.runtime;
		expect(sendPort).toBeDefined();
		expect(listenPort).toBeDefined();
	});

	describe('createRuntimeTransport', () => {
		it('runtime.sendMessage で送信し、応答を返す', async () => {
			const sendMessage = vi.fn(async () => 'response');
			const transport = createRuntimeTransport({ sendMessage });

			await expect(transport(evaluateMessage())).resolves.toBe('response');
			expect(sendMessage).toHaveBeenCalledWith(evaluateMessage());
		});
	});

	describe('listenForMessages', () => {
		it('受信したメッセージと sender を受信処理に渡し、応答を sendResponse で返す', async () => {
			const { runtime, dispatch } = createFakeRuntime();
			const handle = vi.fn<MessageReceiver['handle']>(async () => ({
				ok: true,
				type: 'OPERATION_RESULT',
				operationId: OPERATION_ID,
				trace: TRACE,
				payload: { recorded: true },
			}));
			listenForMessages(runtime, { handle }, vi.fn());

			const { keepChannelOpen, response } = await dispatch(evaluateMessage(), validSender());

			expect(handle).toHaveBeenCalledWith(evaluateMessage(), validSender());
			expect(keepChannelOpen).toEqual([true]);
			expect(response).toMatchObject({ ok: true });
		});

		it('受信処理が reject した場合も失敗応答を返し、エラーを onUnexpectedError に渡す', async () => {
			const { runtime, dispatch } = createFakeRuntime();
			const error = new AppError('LOG_PERSIST_FAILED', 'write failed');
			const onUnexpectedError = vi.fn();
			listenForMessages(runtime, { handle: () => Promise.reject(error) }, onUnexpectedError);

			const { response } = await dispatch(evaluateMessage(), validSender());

			expect(response).toEqual({
				ok: false,
				operationId: OPERATION_ID,
				trace: TRACE,
				error: { reason: 'HANDLER_FAILED', errorCode: 'LOG_PERSIST_FAILED' },
			});
			await vi.waitFor(() => expect(onUnexpectedError).toHaveBeenCalledWith(error));
		});

		it('戻り値の関数で受信を停止する', () => {
			const { runtime, listeners } = createFakeRuntime();
			const stop = listenForMessages(runtime, { handle: vi.fn() }, vi.fn());

			expect(listeners.size).toBe(1);
			stop();
			expect(listeners.size).toBe(0);
		});
	});
});
