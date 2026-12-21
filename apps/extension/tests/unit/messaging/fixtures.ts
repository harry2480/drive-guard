import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	MESSAGE_CHANNEL,
	MESSAGE_PROTOCOL_VERSION,
	type RequestMessage,
} from '@/src/messaging/message-contract';
import type { SenderVerificationPolicy } from '@/src/messaging/verify-sender';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';

export const POLICY: SenderVerificationPolicy = {
	extensionId: EXTENSION_ID,
	allowedOrigins: ['https://drive.google.com'],
};

export const OPERATION_ID = uuid(101);

export const TRACE: TraceContext = {
	traceId: uuid(201),
	spanId: uuid(202),
	parentSpanId: null,
};

/** Content Script（Drive のトップレベルフレーム）から送られた場合の sender */
export const validSender = () => ({
	id: EXTENSION_ID,
	tab: { id: 7, index: 0, active: true },
	frameId: 0,
	documentId: 'DOCUMENT-0001',
	documentLifecycle: 'active',
	url: 'https://drive.google.com/drive/folders/folder-1',
	origin: 'https://drive.google.com',
});

export const evaluateMessage = (): RequestMessage<'OPERATION_EVALUATE'> => ({
	channel: MESSAGE_CHANNEL,
	version: MESSAGE_PROTOCOL_VERSION,
	type: 'OPERATION_EVALUATE',
	operationId: OPERATION_ID,
	trace: TRACE,
	payload: {
		operation: 'TRASH',
		accountId: 'account-1',
		targets: [{ resourceId: 'resource-1', resourceType: 'file', name: '報告書' }],
		screen: {
			viewType: 'FOLDER',
			currentFolderId: 'folder-1',
			breadcrumbIds: ['folder-1', 'root'],
			breadcrumbComplete: true,
		},
	},
});

export const accountIdentifyMessage = (): RequestMessage<'ACCOUNT_IDENTIFY'> => ({
	channel: MESSAGE_CHANNEL,
	version: MESSAGE_PROTOCOL_VERSION,
	type: 'ACCOUNT_IDENTIFY',
	operationId: OPERATION_ID,
	trace: TRACE,
	payload: { email: 'user@example.com', displayName: 'テスト ユーザー', accountIndex: 0 },
});

export const resultMessage = (): RequestMessage<'OPERATION_RESULT'> => ({
	channel: MESSAGE_CHANNEL,
	version: MESSAGE_PROTOCOL_VERSION,
	type: 'OPERATION_RESULT',
	operationId: OPERATION_ID,
	trace: TRACE,
	payload: { result: 'UNKNOWN', resourceIds: ['resource-1'] },
});

/** 時刻と UUID を固定した Logger とその保存先 */
export const createTestLogger = () => {
	let idCount = 0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'messaging',
		sink,
		extensionVersion: '0.0.0',
		now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		generateId: () => uuid(++idCount),
	});
	return { logger, sink };
};
