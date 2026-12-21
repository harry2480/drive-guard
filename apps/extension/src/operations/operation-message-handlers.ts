import type { MessageHandlers } from '@/src/messaging/message-receiver';
import type { OperationOrchestrator } from '@/src/operations/operation-orchestrator';

/**
 * Content Script からの操作メッセージを操作処理フローに渡すハンドラー（要件 7.3）。
 *
 * 送信元（タブ・ドキュメント）は検証済みの sender を使い、メッセージ本文の自己申告は使わない。
 * 起動時の準備（データベースを開き、前回の未完了処理を中断として記録する、#31）が終わるまで待ってから処理する。
 * 準備に失敗した場合は reject し、受信側が失敗応答を返す（Content Script は操作を許可しない）。
 */
export type OperationMessageHandlerDependencies = {
	readonly orchestrator: Pick<OperationOrchestrator, 'evaluate' | 'execute' | 'reportResult'>;
	/** 起動時の準備の完了 */
	readonly ready: Promise<unknown>;
};

export const createOperationMessageHandlers = ({
	orchestrator,
	ready,
}: OperationMessageHandlerDependencies): Required<
	Pick<MessageHandlers, 'OPERATION_EVALUATE' | 'OPERATION_EXECUTE' | 'OPERATION_RESULT'>
> => {
	const toInput = <P>(
		message: {
			readonly operationId: string;
			readonly trace: { traceId: string; spanId: string; parentSpanId: string | null };
			readonly payload: P;
		},
		sender: { readonly tabId: number; readonly documentId: string },
	) => ({
		operationId: message.operationId,
		trace: message.trace,
		sender: { tabId: sender.tabId, documentId: sender.documentId },
		payload: message.payload,
	});
	return {
		OPERATION_EVALUATE: async ({ message, sender }) => {
			await ready;
			return orchestrator.evaluate(toInput(message, sender));
		},
		OPERATION_EXECUTE: async ({ message, sender }) => {
			await ready;
			return orchestrator.execute(toInput(message, sender));
		},
		OPERATION_RESULT: async ({ message, sender }) => {
			await ready;
			return orchestrator.reportResult(toInput(message, sender));
		},
	};
};
