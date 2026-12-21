import { AppError } from '@/src/errors/app-error';
import { createMessageReceiver, type MessageHandlers } from '@/src/messaging/message-receiver';
import { describe, expect, it, vi } from 'vitest';
import {
	createTestLogger,
	evaluateMessage,
	OPERATION_ID,
	POLICY,
	resultMessage,
	TRACE,
	validSender,
} from './fixtures';

const setup = (handlers: MessageHandlers = {}) => {
	const { logger, sink } = createTestLogger();
	const receiver = createMessageReceiver({ policy: POLICY, logger, handlers });
	return { receiver, sink };
};

const evaluateHandler = () =>
	vi.fn<NonNullable<MessageHandlers['OPERATION_EVALUATE']>>(async () => ({
		status: 'DIRECT',
		decision: 'REQUIRE_AUTH',
	}));

describe('createMessageReceiver', () => {
	describe('正常系', () => {
		it('検証済みのメッセージと送信元をハンドラーに渡し、操作識別子・Trace を載せた応答を返す', async () => {
			const handler = evaluateHandler();
			const { receiver, sink } = setup({ OPERATION_EVALUATE: handler });

			const response = await receiver.handle(evaluateMessage(), validSender());

			expect(handler).toHaveBeenCalledWith({
				message: evaluateMessage(),
				sender: {
					tabId: 7,
					frameId: 0,
					documentId: 'DOCUMENT-0001',
					origin: 'https://drive.google.com',
					url: 'https://drive.google.com/drive/folders/folder-1',
				},
			});
			expect(response).toEqual({
				ok: true,
				type: 'OPERATION_EVALUATE',
				operationId: OPERATION_ID,
				trace: TRACE,
				payload: { status: 'DIRECT', decision: 'REQUIRE_AUTH' },
			});
			// 受理したメッセージのログはハンドラー側で記録する
			expect(sink.entries).toEqual([]);
		});

		it('種別ごとに対応するハンドラーだけを呼ぶ', async () => {
			const evaluate = evaluateHandler();
			const result = vi.fn(async () => ({ recorded: true }));
			const { receiver } = setup({ OPERATION_EVALUATE: evaluate, OPERATION_RESULT: result });

			const response = await receiver.handle(resultMessage(), validSender());

			expect(result).toHaveBeenCalledTimes(1);
			expect(evaluate).not.toHaveBeenCalled();
			expect(response).toMatchObject({ ok: true, type: 'OPERATION_RESULT' });
		});
	});

	describe('拒否', () => {
		it('送信元が不正なメッセージはハンドラーに渡さず拒否し、SECURITY ログに記録する', async () => {
			const handler = evaluateHandler();
			const { receiver, sink } = setup({ OPERATION_EVALUATE: handler });

			const response = await receiver.handle(evaluateMessage(), {
				...validSender(),
				frameId: 2,
			});

			expect(handler).not.toHaveBeenCalled();
			expect(response).toEqual({
				ok: false,
				operationId: OPERATION_ID,
				trace: TRACE,
				error: { reason: 'UNTRUSTED_FRAME', errorCode: null },
			});
			expect(sink.entries).toHaveLength(1);
			expect(sink.entries[0]).toMatchObject({
				level: 'WARN',
				category: 'SECURITY',
				event: 'messaging.message_rejected',
				result: 'BLOCKED',
				module: 'messaging',
				operationId: OPERATION_ID,
				traceId: TRACE.traceId,
				spanId: TRACE.spanId,
				context: { reason: 'UNTRUSTED_FRAME', messageType: null, tabId: null, issuePaths: [] },
			});
		});

		it('未知の種別のメッセージを拒否してログに記録する', async () => {
			const { receiver, sink } = setup({ OPERATION_EVALUATE: evaluateHandler() });

			const response = await receiver.handle(
				{ ...evaluateMessage(), type: 'AUTH_SUCCEEDED' },
				validSender(),
			);

			expect(response).toMatchObject({ ok: false, error: { reason: 'UNKNOWN_TYPE' } });
			expect(sink.entries[0]).toMatchObject({
				event: 'messaging.message_rejected',
				context: { reason: 'UNKNOWN_TYPE', messageType: null, tabId: 7 },
			});
		});

		it('ハンドラーが登録されていない種別は UNKNOWN_TYPE として拒否する', async () => {
			const { receiver, sink } = setup({ OPERATION_EVALUATE: evaluateHandler() });

			const response = await receiver.handle(resultMessage(), validSender());

			expect(response).toMatchObject({ ok: false, error: { reason: 'UNKNOWN_TYPE' } });
			expect(sink.entries[0]?.context).toMatchObject({
				reason: 'UNKNOWN_TYPE',
				messageType: 'OPERATION_RESULT',
			});
		});

		it('不正な payload を拒否し、不正箇所のパスだけをログに記録する', async () => {
			const handler = evaluateHandler();
			const { receiver, sink } = setup({ OPERATION_EVALUATE: handler });
			const message = evaluateMessage();

			const response = await receiver.handle(
				{ ...message, payload: { ...message.payload, accountId: '' } },
				validSender(),
			);

			expect(handler).not.toHaveBeenCalled();
			expect(response).toMatchObject({
				ok: false,
				operationId: OPERATION_ID,
				error: { reason: 'INVALID_PAYLOAD' },
			});
			expect(sink.entries[0]?.context).toEqual({
				reason: 'INVALID_PAYLOAD',
				messageType: 'OPERATION_EVALUATE',
				tabId: 7,
				issuePaths: ['payload.accountId'],
			});
		});

		it('封筒が不正で操作識別子を読み取れない場合は null で記録する', async () => {
			const { receiver, sink } = setup({ OPERATION_EVALUATE: evaluateHandler() });

			const response = await receiver.handle('hello', validSender());

			expect(response).toEqual({
				ok: false,
				operationId: null,
				trace: null,
				error: { reason: 'INVALID_ENVELOPE', errorCode: null },
			});
			expect(sink.entries[0]).toMatchObject({ operationId: null, traceId: null });
		});

		it('メッセージ中の値（リソース名等）をログに含めない', async () => {
			const { receiver, sink } = setup({});
			const message = evaluateMessage();

			await receiver.handle(
				{ ...message, payload: { ...message.payload, extra: 'leak-marker-value' } },
				validSender(),
			);

			expect(JSON.stringify(sink.entries)).not.toContain('leak-marker-value');
			expect(JSON.stringify(sink.entries)).not.toContain('報告書');
		});
	});

	describe('ハンドラーの失敗', () => {
		it('ハンドラーが例外を投げた場合は失敗応答を返し、エラーコード付きでログに記録する', async () => {
			const { receiver, sink } = setup({
				OPERATION_EVALUATE: async () => {
					throw new AppError('STORAGE_READ_FAILED', 'read failed');
				},
			});

			const response = await receiver.handle(evaluateMessage(), validSender());

			expect(response).toEqual({
				ok: false,
				operationId: OPERATION_ID,
				trace: TRACE,
				error: { reason: 'HANDLER_FAILED', errorCode: 'STORAGE_READ_FAILED' },
			});
			expect(sink.entries[0]).toMatchObject({
				level: 'ERROR',
				category: 'ERROR',
				event: 'messaging.message_failed',
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});

		it('ハンドラーの応答が契約に合わない場合は INVALID_RESPONSE として拒否する', async () => {
			const { receiver, sink } = setup({
				// UNKNOWN を ALLOW にする応答は契約違反（Fail Closed）
				OPERATION_EVALUATE: async () => ({ status: 'UNKNOWN', decision: 'ALLOW' }),
			});

			const response = await receiver.handle(evaluateMessage(), validSender());

			expect(response).toMatchObject({ ok: false, error: { reason: 'INVALID_RESPONSE' } });
			expect(sink.entries[0]?.context).toMatchObject({
				reason: 'INVALID_RESPONSE',
				issuePaths: ['decision'],
			});
		});

		it('ログの保存に失敗した場合は reject する（握りつぶさない）', async () => {
			const receiver = createMessageReceiver({
				policy: POLICY,
				handlers: {},
				logger: {
					log: () => Promise.reject(new AppError('LOG_PERSIST_FAILED', 'write failed')),
					startTrace: () => TRACE,
					startSpan: () => Promise.reject(new Error('not used')),
				},
			});

			await expect(receiver.handle('hello', validSender())).rejects.toMatchObject({
				code: 'LOG_PERSIST_FAILED',
			});
		});
	});
});
