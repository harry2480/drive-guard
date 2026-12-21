import { AppError } from '@/src/errors/app-error';
import { UNHANDLED_ERROR_EVENTS } from '@/src/logging/global-error-handler';
import {
	createErrorReportHandler,
	createErrorReportSender,
	toErrorReportPayload,
} from '@/src/messaging/error-report';
import {
	createFailureResponse,
	REQUEST_SCHEMAS,
	type RequestMessage,
} from '@/src/messaging/message-contract';
import { createMessageReceiver } from '@/src/messaging/message-receiver';
import type { MessageTransport } from '@/src/messaging/message-sender';
import { describe, expect, it, vi } from 'vitest';
import { createTestLogger, POLICY, uuid, validSender } from './fixtures';

const generateIds = () => {
	let count = 0;
	return () => uuid(300 + ++count);
};

/** 受信側（Service Worker）までつないだ送信処理 */
const connect = () => {
	const { logger, sink } = createTestLogger();
	const receiver = createMessageReceiver({
		policy: POLICY,
		logger,
		handlers: { ERROR_REPORT: createErrorReportHandler(logger) },
	});
	const transport = vi.fn<MessageTransport>((message) => receiver.handle(message, validSender()));
	const report = createErrorReportSender({ transport, generateId: generateIds() });
	return { report, transport, sink };
};

describe('toErrorReportPayload', () => {
	it('エラーを正規化・サニタイズして payload にする', () => {
		const payload = toErrorReportPayload('EXCEPTION', new Error('failed token=secret-value'));
		expect(payload).toMatchObject({
			kind: 'EXCEPTION',
			errorCode: 'UNHANDLED_EXCEPTION',
			errorName: 'Error',
		});
		expect(payload.errorMessage).not.toContain('secret-value');
		expect(payload.stackTrace).not.toBeNull();
	});

	it('エラーコードを持つ例外はそのコードを使い、Error 以外の値は名前とスタックを持たない', () => {
		expect(
			toErrorReportPayload('REJECTION', new AppError('STORAGE_READ_FAILED', 'x')),
		).toMatchObject({ errorCode: 'STORAGE_READ_FAILED', errorName: 'AppError' });
		expect(toErrorReportPayload('REJECTION', { password: 'secret' })).toEqual({
			kind: 'REJECTION',
			errorCode: 'UNHANDLED_EXCEPTION',
			errorName: null,
			errorMessage: 'Non-error value thrown: object',
			stackTrace: null,
		});
	});

	it('長いメッセージ・スタックを切り詰めても契約の上限に収まる', () => {
		const error = new Error('x'.repeat(10_000));
		error.stack = 'y'.repeat(20_000);
		const payload = toErrorReportPayload('EXCEPTION', error);
		expect(REQUEST_SCHEMAS.ERROR_REPORT.shape.payload.safeParse(payload).success).toBe(true);
	});
});

describe('ERROR_REPORT の送受信', () => {
	it('Content Script の未処理例外を Service Worker のログに記録する', async () => {
		const { report, transport, sink } = connect();
		const error = new Error('content failure');
		error.stack =
			'Error: content failure\n    at chrome-extension://id/content-scripts/content.js:1:1';

		await report('EXCEPTION', error);

		const message = transport.mock.calls[0]?.[0] as RequestMessage<'ERROR_REPORT'>;
		expect(message).toMatchObject({
			type: 'ERROR_REPORT',
			operationId: uuid(301),
			trace: { traceId: uuid(302), spanId: uuid(303), parentSpanId: null },
		});
		expect(sink.entries).toHaveLength(1);
		expect(sink.entries[0]).toMatchObject({
			level: 'ERROR',
			category: 'ERROR',
			event: UNHANDLED_ERROR_EVENTS.EXCEPTION,
			result: 'FAILURE',
			errorCode: 'UNHANDLED_EXCEPTION',
			errorMessage: 'Error: content failure',
			stackTrace: error.stack,
			traceId: uuid(302),
			context: { executionContext: 'content-script', kind: 'EXCEPTION', tabId: 7 },
		});
	});

	it('Promise Rejection の値とエラーコードを引き継いで記録する', async () => {
		const { report, sink } = connect();
		await report('REJECTION', new AppError('STORAGE_WRITE_FAILED', 'write failed'));
		await report('REJECTION', 'plain rejection');

		expect(sink.entries[0]).toMatchObject({
			event: UNHANDLED_ERROR_EVENTS.REJECTION,
			errorCode: 'STORAGE_WRITE_FAILED',
			errorMessage: 'AppError: write failed',
		});
		expect(sink.entries[1]).toMatchObject({
			errorCode: 'UNHANDLED_EXCEPTION',
			errorMessage: 'plain rejection',
			stackTrace: null,
		});
	});

	it('Service Worker が拒否した場合（送信元の検証失敗等）は reject する', async () => {
		const transport = vi.fn<MessageTransport>(async (message) =>
			createFailureResponse(
				{ operationId: message.operationId, trace: message.trace },
				'UNTRUSTED_ORIGIN',
			),
		);
		const report = createErrorReportSender({ transport, generateId: generateIds() });

		await expect(report('EXCEPTION', new Error('boom'))).rejects.toMatchObject({
			code: 'LOG_PERSIST_FAILED',
			message: 'Error report was not recorded: UNTRUSTED_ORIGIN',
		});
	});

	it('不正な応答・通信の失敗は reject する', async () => {
		const invalid = createErrorReportSender({
			transport: async () => ({ ok: true }),
			generateId: generateIds(),
		});
		await expect(invalid('EXCEPTION', new Error('boom'))).rejects.toMatchObject({
			message: 'Error report was not recorded: INVALID_RESPONSE',
		});

		const disconnected = new Error('Could not establish connection');
		const failing = createErrorReportSender({
			transport: () => Promise.reject(disconnected),
			generateId: generateIds(),
		});
		await expect(failing('EXCEPTION', new Error('boom'))).rejects.toBe(disconnected);
	});

	it('ID が UUID でない場合は送信しない', async () => {
		const transport = vi.fn<MessageTransport>();
		const report = createErrorReportSender({ transport, generateId: () => 'not-a-uuid' });
		await expect(report('EXCEPTION', new Error('boom'))).rejects.toMatchObject({
			code: 'LOG_PERSIST_FAILED',
		});
		expect(transport).not.toHaveBeenCalled();
	});

	it('受信側でログの保存に失敗した場合は記録できなかったものとして扱う', async () => {
		const { logger } = createTestLogger();
		const failingLogger = { ...logger, log: () => Promise.reject(new Error('disk full')) };
		const handler = createErrorReportHandler(failingLogger);
		const message: RequestMessage<'ERROR_REPORT'> = {
			channel: 'drive-guard',
			version: 1,
			type: 'ERROR_REPORT',
			operationId: uuid(1),
			trace: { traceId: uuid(2), spanId: uuid(3), parentSpanId: null },
			payload: toErrorReportPayload('EXCEPTION', new Error('boom')),
		};
		await expect(
			handler({
				message,
				sender: {
					tabId: 7,
					frameId: 0,
					documentId: 'DOCUMENT-0001',
					origin: 'https://drive.google.com',
					url: 'https://drive.google.com/drive/my-drive',
				},
			}),
		).rejects.toThrow('disk full');
	});
});
