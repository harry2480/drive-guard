import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountManager } from '@/src/accounts/account-manager';
import { createAccountIdentifyHandler } from '@/src/accounts/account-message-handler';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createMessageReceiver } from '@/src/messaging/message-receiver';
import { createDataStore } from '@/src/storage/data-store';
import {
	accountIdentifyMessage,
	createTestLogger,
	OPERATION_ID,
	POLICY,
	TRACE,
	validSender,
} from '../messaging/fixtures';
import { createTestDatabase, createTestStorageLog, uuid } from '../helpers/storage-test-setup';

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

const setup = () => {
	const db = createTestDatabase();
	opened.push(db);
	const { storageLog } = createTestStorageLog();
	let logId = 0;
	const accountManager = createAccountManager({
		dataStore: createDataStore({ db, storageLog }),
		logger: createLogger({
			module: 'accounts',
			sink: new InMemoryLogSink(),
			extensionVersion: '0.0.0',
			now: () => Date.parse('2026-01-01T00:00:00.000Z'),
			generateId: () => uuid(9000 + ++logId),
		}),
		now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		generateId: () => uuid(1),
	});
	const { logger } = createTestLogger();
	const receiver = createMessageReceiver({
		policy: POLICY,
		logger,
		handlers: {
			ACCOUNT_IDENTIFY: createAccountIdentifyHandler({ accountManager, ready: Promise.resolve() }),
		},
	});
	return { accountManager, receiver };
};

describe('createAccountIdentifyHandler', () => {
	it('検証済みの送信元タブでアカウントを識別し、拡張機能が発行した ID を返す', async () => {
		const { accountManager, receiver } = setup();

		const response = await receiver.handle(accountIdentifyMessage(), validSender());

		expect(response).toEqual({
			ok: true,
			type: 'ACCOUNT_IDENTIFY',
			operationId: OPERATION_ID,
			trace: TRACE,
			payload: { accountId: uuid(1) },
		});
		const current = accountManager.getCurrentAccount(validSender().tab.id);
		expect(current.status).toBe('identified');
	});

	it('メールアドレスを取得できない場合は null を返し、タブを特定不能にする（Fail Closed）', async () => {
		const { accountManager, receiver } = setup();
		const message = {
			...accountIdentifyMessage(),
			payload: { email: null, displayName: 'テスト ユーザー', accountIndex: 0 },
		};

		const response = await receiver.handle(message, validSender());

		expect(response).toMatchObject({ ok: true, payload: { accountId: null } });
		expect(accountManager.getCurrentAccount(validSender().tab.id)).toMatchObject({
			status: 'unresolved',
			reason: 'EMAIL_MISSING',
		});
	});

	it('payload でタブを自己申告するメッセージは拒否する', async () => {
		const { receiver } = setup();
		const message = accountIdentifyMessage();

		const response = await receiver.handle(
			{ ...message, payload: { ...message.payload, tabId: 99 } },
			validSender(),
		);

		expect(response).toMatchObject({ ok: false, error: { reason: 'INVALID_PAYLOAD' } });
	});

	it('起動時の準備が終わるまで識別しない。準備に失敗した場合は reject する', async () => {
		const identify = vi.fn();
		const ready = Promise.reject(new Error('open failed'));
		ready.catch(() => undefined);
		const handler = createAccountIdentifyHandler({ accountManager: { identify }, ready });

		await expect(
			handler({
				message: accountIdentifyMessage(),
				sender: {
					tabId: 7,
					frameId: 0,
					documentId: 'DOCUMENT-0001',
					origin: 'https://drive.google.com',
					url: validSender().url,
				},
			}),
		).rejects.toThrow('open failed');
		expect(identify).not.toHaveBeenCalled();
	});
});
