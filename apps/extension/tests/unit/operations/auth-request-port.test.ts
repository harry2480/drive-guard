import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import {
	AUTH_REQUEST_PORT_NAME,
	type AuthPort,
	buildAuthPageUrl,
	createAuthRequestPortServer,
	createPortAuthRequestGateway,
	readAuthRequestId,
} from '@/src/operations/auth-request-port';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const AUTH_PAGE_URL = `chrome-extension://${EXTENSION_ID}/auth.html`;
const REQUEST_ID = uuid(1);
const PASSWORD = 'correct horse battery staple';

/** 片側の Port のフェイク。送られたメッセージと、相手側からの受信・切断を操作できる */
const createFakePort = (sender?: unknown, name = AUTH_REQUEST_PORT_NAME) => {
	const messageListeners: ((message: unknown) => void)[] = [];
	const disconnectListeners: (() => void)[] = [];
	const sent: unknown[] = [];
	const disconnect = vi.fn<() => void>();
	const port = {
		name,
		sender,
		postMessage: (message) => {
			sent.push(message);
		},
		onMessage: { addListener: (listener) => messageListeners.push(listener) },
		onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
		disconnect,
	} satisfies AuthPort;
	return {
		port,
		sent,
		receive: (message: unknown) => {
			for (const listener of messageListeners) listener(message);
		},
		disconnectFromPeer: () => {
			for (const listener of disconnectListeners) listener();
		},
	};
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setupServer = () => {
	const sink = new InMemoryLogSink();
	let count = 0;
	const logger = createLogger({
		module: 'auth',
		sink,
		extensionVersion: '0.0.0',
		now: () => 0,
		generateId: () => uuid(500 + ++count),
	});
	const orchestrator = {
		loadAuthRequest: vi.fn(async (): Promise<never | null> => null),
		submitPassword: vi.fn(async () => ({ status: 'AUTHORIZED' }) as const),
		cancelAuthentication: vi.fn(async () => undefined),
	};
	const onError = vi.fn();
	const server = createAuthRequestPortServer({
		orchestrator,
		extensionId: EXTENSION_ID,
		authPageUrl: AUTH_PAGE_URL,
		logger,
		onError,
	});
	const connect = (
		sender: unknown = { id: EXTENSION_ID, url: `${AUTH_PAGE_URL}?requestId=${REQUEST_ID}` },
	) => {
		const fake = createFakePort(sender);
		server.handleConnect(fake.port);
		return fake;
	};
	return { server, orchestrator, sink, onError, connect };
};

describe('auth-request-port', () => {
	it('認証画面の URL に認証要求 ID を付け、読み取れる', () => {
		const url = buildAuthPageUrl(AUTH_PAGE_URL, REQUEST_ID);
		expect(url).toBe(`${AUTH_PAGE_URL}?requestId=${REQUEST_ID}`);
		expect(readAuthRequestId(new URL(url).search)).toBe(REQUEST_ID);
		expect(readAuthRequestId('?requestId=not-a-uuid')).toBeNull();
		expect(readAuthRequestId('')).toBeNull();
	});

	describe('Service Worker 側', () => {
		it('認証画面以外からの接続は切断して記録する', async () => {
			const t = setupServer();
			const fromDrive = t.connect({
				id: EXTENSION_ID,
				url: 'https://drive.google.com/drive/my-drive',
			});
			const otherExtension = t.connect({ id: 'other', url: AUTH_PAGE_URL });
			await flush();

			expect(fromDrive.port.disconnect).toHaveBeenCalled();
			expect(otherExtension.port.disconnect).toHaveBeenCalled();
			expect(t.sink.entries.map((entry) => entry.event)).toEqual([
				'auth_port.connection_rejected',
				'auth_port.connection_rejected',
			]);
		});

		it('別名の接続は扱わない', () => {
			const t = setupServer();
			const fake = createFakePort({ id: EXTENSION_ID, url: AUTH_PAGE_URL }, 'other');
			t.server.handleConnect(fake.port);
			expect(fake.port.disconnect).not.toHaveBeenCalled();
		});

		it('取得・認証・キャンセルを操作処理フローに渡して応答する', async () => {
			const t = setupServer();
			const view = { requestId: REQUEST_ID };
			t.orchestrator.loadAuthRequest.mockResolvedValueOnce(view as never);
			const page = t.connect();

			page.receive({ id: uuid(11), requestId: REQUEST_ID, type: 'LOAD' });
			page.receive({
				id: uuid(12),
				requestId: REQUEST_ID,
				type: 'SUBMIT_PASSWORD',
				password: PASSWORD,
			});
			page.receive({
				id: uuid(13),
				requestId: REQUEST_ID,
				type: 'CANCEL',
				reason: 'USER_CANCELLED',
			});
			await flush();

			expect(t.orchestrator.submitPassword).toHaveBeenCalledWith(REQUEST_ID, PASSWORD);
			expect(t.orchestrator.cancelAuthentication).toHaveBeenCalledWith(
				REQUEST_ID,
				'USER_CANCELLED',
			);
			// 応答は処理が終わった順に届くため、順序は問わない
			expect(page.sent).toHaveLength(3);
			expect(page.sent).toEqual(
				expect.arrayContaining([
					{ id: uuid(11), ok: true, payload: view },
					{ id: uuid(12), ok: true, payload: { status: 'AUTHORIZED' } },
					{ id: uuid(13), ok: true, payload: null },
				]),
			);
		});

		it('無効な認証要求の取得は失敗として応答する', async () => {
			const t = setupServer();
			const page = t.connect();
			page.receive({ id: uuid(11), requestId: REQUEST_ID, type: 'LOAD' });
			await flush();
			expect(page.sent).toEqual([{ id: uuid(11), ok: false, errorCode: 'GRANT_EXPIRED' }]);
		});

		it('1つの接続で別の認証要求は扱わない', async () => {
			const t = setupServer();
			const page = t.connect();
			page.receive({ id: uuid(11), requestId: REQUEST_ID, type: 'LOAD' });
			page.receive({
				id: uuid(12),
				requestId: uuid(2),
				type: 'SUBMIT_PASSWORD',
				password: PASSWORD,
			});
			await flush();
			expect(t.orchestrator.submitPassword).not.toHaveBeenCalled();
			expect(page.sent).toContainEqual({
				id: uuid(12),
				ok: false,
				errorCode: 'AUTH_VERIFICATION_FAILED',
			});
		});

		it('不正なメッセージは拒否し、パスワードをログに残さない', async () => {
			const t = setupServer();
			const page = t.connect();
			page.receive({
				id: uuid(11),
				requestId: REQUEST_ID,
				type: 'SUBMIT_PASSWORD',
				password: PASSWORD,
				extra: 1,
			});
			await flush();

			expect(t.orchestrator.submitPassword).not.toHaveBeenCalled();
			expect(page.sent).toEqual([
				{ id: uuid(11), ok: false, errorCode: 'AUTH_VERIFICATION_FAILED' },
			]);
			expect(JSON.stringify(t.sink.entries)).not.toContain(PASSWORD);
		});

		it('接続が切れたら認証待ちの操作をキャンセルとして扱う', async () => {
			const t = setupServer();
			const page = t.connect();
			page.receive({ id: uuid(11), requestId: REQUEST_ID, type: 'LOAD' });
			await flush();
			page.disconnectFromPeer();
			await flush();
			expect(t.orchestrator.cancelAuthentication).toHaveBeenCalledWith(REQUEST_ID, 'WINDOW_CLOSED');
		});
	});

	describe('認証画面側のゲートウェイ', () => {
		const setupGateway = () => {
			const fake = createFakePort();
			let count = 0;
			const connect = vi.fn(() => fake.port);
			const gateway = createPortAuthRequestGateway({
				connect,
				requestId: REQUEST_ID,
				generateId: () => uuid(100 + ++count),
			});
			return { fake, connect, gateway };
		};

		it('要求を送って対応する応答で解決する', async () => {
			const t = setupGateway();
			const loading = t.gateway.load();
			expect(t.fake.sent).toEqual([{ type: 'LOAD', id: uuid(101), requestId: REQUEST_ID }]);
			t.fake.receive({ id: uuid(101), ok: true, payload: { view: 1 } });
			await expect(loading).resolves.toEqual({ view: 1 });

			const submitting = t.gateway.submitPassword(PASSWORD);
			t.fake.receive({ id: uuid(102), ok: true, payload: { status: 'AUTHORIZED' } });
			await expect(submitting).resolves.toEqual({ status: 'AUTHORIZED' });
			expect(t.connect).toHaveBeenCalledTimes(1);
		});

		it('失敗応答と切断では reject する', async () => {
			const t = setupGateway();
			const loading = t.gateway.load();
			t.fake.receive({ id: uuid(101), ok: false, errorCode: 'GRANT_EXPIRED' });
			await expect(loading).rejects.toMatchObject({ code: 'GRANT_EXPIRED' });

			const cancelling = t.gateway.cancel('USER_CANCELLED');
			t.fake.disconnectFromPeer();
			await expect(cancelling).rejects.toBeInstanceOf(AppError);
			await expect(t.gateway.load()).rejects.toMatchObject({ code: 'AUTH_VERIFICATION_FAILED' });
		});
	});
});
