import type { DeleteSnapshot } from '@/src/adapters/google-drive/drive-delete-snapshot';
import type { Logger } from '@/src/logging/logger';
import { createRootTraceContext, type GenerateId } from '@/src/logging/trace-context';
import type { MessageResponse } from '@/src/messaging/message-contract';
import type { MessageSender } from '@/src/messaging/message-sender';

/**
 * 遮断した削除操作の判定を Service Worker に依頼する（要件 7.3 の 3〜13）。
 *
 * 1. 画面から読み取ったアカウント識別情報を ACCOUNT_IDENTIFY で送り、拡張機能のアカウント ID を得る
 * 2. 同じ operationId・Trace で OPERATION_EVALUATE を送る。アカウントを特定できない場合は accountId を null にして送り、
 *    Service Worker 側で判定不能として拒否・記録させる（FR-021）
 *
 * 対象を確定できない場合（選択がない、ID を読めない行がある）は送信せず、遮断したままにする（Fail Closed）。
 * 判定結果に関わらず、遮断した操作はここでは再実行しない。許可後の再実行は再実行処理（#66）で行う。
 * 通信の失敗は reject する（呼び出し側でエラーとして報告する）。
 */

const DRIVE_ADAPTER_EVENTS = {
	notSent: 'drive.delete_not_sent',
	evaluated: 'drive.delete_evaluated',
} as const;

export type DeleteEvaluationOutcome =
	| { readonly status: 'NOT_SENT'; readonly reason: 'NO_TARGETS' | 'INVALID_TARGET' }
	| {
			readonly status: 'EVALUATED';
			readonly operationId: string;
			readonly accountId: string | null;
			readonly response: MessageResponse<'OPERATION_EVALUATE'>;
	  };

export type DeleteEvaluatorDependencies = {
	readonly sender: MessageSender;
	readonly logger: Logger;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: GenerateId;
};

export type DeleteEvaluator = (snapshot: DeleteSnapshot) => Promise<DeleteEvaluationOutcome>;

export const createDeleteEvaluator = ({
	sender,
	logger,
	generateId,
}: DeleteEvaluatorDependencies): DeleteEvaluator => {
	return async (snapshot) => {
		const { operation, targets, screen, account } = snapshot;
		if (!targets.ok) {
			await logger.log({
				level: 'WARN',
				category: 'OPERATION',
				event: DRIVE_ADAPTER_EVENTS.notSent,
				message: '削除操作の対象を画面から特定できないため、判定を依頼せず遮断しました',
				result: 'BLOCKED',
				operation,
				context: { reason: targets.reason, viewType: screen.viewType },
			});
			return { status: 'NOT_SENT', reason: targets.reason };
		}

		const operationId = generateId();
		const trace = createRootTraceContext(generateId);
		const identified = await sender.send('ACCOUNT_IDENTIFY', {
			operationId,
			trace,
			payload: account,
		});
		const accountId = identified.ok ? identified.payload.accountId : null;

		const response = await sender.send('OPERATION_EVALUATE', {
			operationId,
			trace,
			payload: { operation, accountId, targets: [...targets.targets], screen },
		});
		await logger.log({
			level: response.ok ? 'INFO' : 'WARN',
			category: 'OPERATION',
			event: DRIVE_ADAPTER_EVENTS.evaluated,
			message: '削除操作の判定を受け取りました。操作は遮断したままです',
			result: 'BLOCKED',
			operationId,
			trace,
			accountId,
			operation,
			resourceIds: targets.targets.map((target) => target.resourceId),
			context: response.ok
				? { decision: response.payload.decision, status: response.payload.status }
				: { reason: response.error.reason },
		});
		return { status: 'EVALUATED', operationId, accountId, response };
	};
};
