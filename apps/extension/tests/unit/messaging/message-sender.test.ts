import { createChildTraceContext } from '@/src/logging/trace-context';
import { createMessageReceiver, type MessageHandlers } from '@/src/messaging/message-receiver';
import { createMessageSender, type MessageTransport } from '@/src/messaging/message-sender';
import { describe, expect, it, vi } from 'vitest';
import {
	createTestLogger,
	evaluateMessage,
	OPERATION_ID,
	POLICY,
	TRACE,
	uuid,
	validSender,
} from './fixtures';

const evaluateInput = () => ({
	operationId: OPERATION_ID,
	trace: TRACE,
	payload: evaluateMessage().payload,
});

const setup = (transport: MessageTransport) => {
	const { logger, sink } = createTestLogger();
	return { sender: createMessageSender({ transport, logger }), sink };
};

describe('createMessageSender', () => {
	it('封筒を付けた要求を送り、操作識別子・Trace が一致する応答を返す', async () => {
		const transport = vi.fn<MessageTransport>(async (message) => ({
			ok: true,
			type: message.type,
			operationId: message.operationId,
			trace: message.trace,
			payload: { status: 'UNPROTECTED', decision: 'ALLOW' },
		}));
		const { sender, sink } = setup(transport);

		const response = await sender.send('OPERATION_EVALUATE', evaluateInput());

		expect(transport).toHaveBeenCalledWith(evaluateMessage());
		expect(response).toEqual({
			ok: true,
			type: 'OPERATION_EVALUATE',
			operationId: OPERATION_ID,
			trace: TRACE,
			payload: { status: 'UNPROTECTED', decision: 'ALLOW' },
		});
		expect(sink.entries).toEqual([]);
	});

	it('Content Script → Service Worker で操作識別子と Trace ID が伝搬される', async () => {
		const { logger } = createTestLogger();
		const handler = vi.fn<NonNullable<MessageHandlers['OPERATION_EVALUATE']>>(async () => ({
			status: 'DIRECT',
			decision: 'REQUIRE_AUTH',
		}));
		const receiver = createMessageReceiver({
			policy: POLICY,
			logger,
			handlers: { OPERATION_EVALUATE: handler },
		});
		const { sender } = setup((message) => receiver.handle(message, validSender()));
		const childTrace = createChildTraceContext(TRACE, () => uuid(300));

		const response = await sender.send('OPERATION_EVALUATE', {
			...evaluateInput(),
			trace: childTrace,
		});

		const received = handler.mock.calls[0]?.[0];
		expect(received?.message.operationId).toBe(OPERATION_ID);
		expect(received?.message.trace).toEqual({
			traceId: TRACE.traceId,
			spanId: uuid(300),
			parentSpanId: TRACE.spanId,
		});
		expect(response).toMatchObject({ ok: true, operationId: OPERATION_ID, trace: childTrace });
	});

	it('受信側の失敗応答をそのまま返す', async () => {
		const failure = {
			ok: false,
			operationId: OPERATION_ID,
			trace: TRACE,
			error: { reason: 'UNTRUSTED_FRAME', errorCode: null },
		};
		const { sender, sink } = setup(async () => failure);

		await expect(sender.send('OPERATION_EVALUATE', evaluateInput())).resolves.toEqual(failure);
		expect(sink.entries).toEqual([]);
	});

	it('契約に合わない要求は送信せずに拒否し、ログに記録する', async () => {
		const transport = vi.fn<MessageTransport>();
		const { sender, sink } = setup(transport);
		const input = evaluateInput();

		const response = await sender.send('OPERATION_EVALUATE', {
			...input,
			payload: { ...input.payload, targets: [] },
		});

		expect(transport).not.toHaveBeenCalled();
		expect(response).toEqual({
			ok: false,
			operationId: OPERATION_ID,
			trace: TRACE,
			error: { reason: 'INVALID_PAYLOAD', errorCode: null },
		});
		expect(sink.entries[0]).toMatchObject({
			category: 'SECURITY',
			event: 'messaging.message_rejected',
			result: 'BLOCKED',
			context: { reason: 'INVALID_PAYLOAD', messageType: 'OPERATION_EVALUATE' },
		});
	});

	it.each([
		['契約に合わない応答', { ok: true, type: 'OPERATION_EVALUATE', payload: {} }, undefined],
		['応答なし', undefined, undefined],
		[
			'判定不能を許可する応答',
			{
				ok: true,
				type: 'OPERATION_EVALUATE',
				operationId: OPERATION_ID,
				trace: TRACE,
				payload: { status: 'UNKNOWN', decision: 'ALLOW' },
			},
			undefined,
		],
		[
			'他の種別の応答',
			{
				ok: true,
				type: 'OPERATION_RESULT',
				operationId: OPERATION_ID,
				trace: TRACE,
				payload: { recorded: true },
			},
			undefined,
		],
		[
			'操作識別子が異なる応答',
			{
				ok: true,
				type: 'OPERATION_EVALUATE',
				operationId: uuid(999),
				trace: TRACE,
				payload: { status: 'DIRECT', decision: 'REQUIRE_AUTH' },
			},
			['operationId'],
		],
		[
			'Trace が異なる応答',
			{
				ok: true,
				type: 'OPERATION_EVALUATE',
				operationId: OPERATION_ID,
				trace: { ...TRACE, traceId: uuid(998) },
				payload: { status: 'DIRECT', decision: 'REQUIRE_AUTH' },
			},
			['trace'],
		],
		[
			'操作識別子が異なる失敗応答',
			{
				ok: false,
				operationId: uuid(999),
				trace: null,
				error: { reason: 'HANDLER_FAILED', errorCode: null },
			},
			['operationId'],
		],
	])('%s は INVALID_RESPONSE として拒否し、ログに記録する', async (_label, raw, issuePaths) => {
		const { sender, sink } = setup(async () => raw);

		const response = await sender.send('OPERATION_EVALUATE', evaluateInput());

		expect(response).toEqual({
			ok: false,
			operationId: OPERATION_ID,
			trace: TRACE,
			error: { reason: 'INVALID_RESPONSE', errorCode: null },
		});
		expect(sink.entries[0]).toMatchObject({
			event: 'messaging.message_rejected',
			context: { reason: 'INVALID_RESPONSE' },
		});
		if (issuePaths !== undefined) {
			expect(sink.entries[0]?.context.issuePaths).toEqual(issuePaths);
		}
	});

	it('通信に失敗した場合は reject する（握りつぶさない）', async () => {
		const { sender } = setup(async () => {
			throw new Error('Could not establish connection');
		});

		await expect(sender.send('OPERATION_EVALUATE', evaluateInput())).rejects.toThrow(
			'Could not establish connection',
		);
	});
});
