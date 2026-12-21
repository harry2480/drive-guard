import { describe, expect, it, vi } from 'vitest';
import { createOperationMessageHandlers } from '@/src/operations/operation-message-handlers';
import { evaluateMessage, resultMessage, validSender } from '../messaging/fixtures';

const sender = {
	tabId: 7,
	frameId: 0,
	documentId: 'DOCUMENT-0001',
	origin: 'https://drive.google.com',
	url: validSender().url,
};

describe('createOperationMessageHandlers', () => {
	it('起動時の準備が終わってから、検証済みの送信元で操作処理フローに渡す', async () => {
		let resolveReady: () => void = () => undefined;
		const ready = new Promise<void>((resolve) => {
			resolveReady = resolve;
		});
		const orchestrator = {
			evaluate: vi.fn(async () => ({ status: 'UNPROTECTED', decision: 'ALLOW' }) as const),
			execute: vi.fn(async () => ({ permitted: false, errorCode: 'GRANT_MISMATCH' }) as const),
			reportResult: vi.fn(async () => ({ recorded: true })),
		};
		const handlers = createOperationMessageHandlers({ orchestrator, ready });

		const evaluating = handlers.OPERATION_EVALUATE({ message: evaluateMessage(), sender });
		await Promise.resolve();
		expect(orchestrator.evaluate).not.toHaveBeenCalled();
		resolveReady();
		await expect(evaluating).resolves.toEqual({ status: 'UNPROTECTED', decision: 'ALLOW' });
		expect(orchestrator.evaluate).toHaveBeenCalledWith({
			operationId: evaluateMessage().operationId,
			trace: evaluateMessage().trace,
			sender: { tabId: 7, documentId: 'DOCUMENT-0001' },
			payload: evaluateMessage().payload,
		});

		await handlers.OPERATION_RESULT({ message: resultMessage(), sender });
		expect(orchestrator.reportResult).toHaveBeenCalledTimes(1);
	});

	it('準備に失敗した場合は reject する（受信側が失敗応答を返す）', async () => {
		const ready = Promise.reject(new Error('open failed'));
		ready.catch(() => undefined);
		const orchestrator = { evaluate: vi.fn(), execute: vi.fn(), reportResult: vi.fn() };
		const handlers = createOperationMessageHandlers({ orchestrator, ready });
		await expect(
			handlers.OPERATION_EVALUATE({ message: evaluateMessage(), sender }),
		).rejects.toThrow('open failed');
		expect(orchestrator.evaluate).not.toHaveBeenCalled();
	});
});
