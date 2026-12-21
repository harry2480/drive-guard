/**
 * 追加認証画面（UI-007）と Service Worker の操作処理フローをつなぐポート通信（要件 FR-012、FR-014、14.4）。
 *
 * - 画面は `runtime.connect` で Service Worker に接続し、認証要求の取得・パスワード認証・キャンセルを送る
 * - パスワードは拡張機能ページから Service Worker へだけ送る。Content Script には渡さない
 * - Service Worker は送信元が本拡張機能の認証画面（auth.html）であることを検証し、それ以外の接続は切断する
 * - 1つの接続は最初に扱った認証要求だけに使う。別の認証要求を送られた場合は拒否する
 * - 接続が切れた場合（画面を閉じた・再読み込みした等）は、認証待ちの操作をキャンセルとして扱う。
 *   pagehide の通知は届かない場合があるため、Service Worker 側でも切断をキャンセルにする（AC-021・AC-038）
 * - メッセージは Zod で検証する。パスワードはログに残さない（不正な項目名だけを記録する）
 */
import { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import { type ErrorCode, isErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import { toIssuePaths } from '@/src/messaging/parse-message';
import type { AuthRequestGateway } from '@/src/operations/auth-request-gateway';
import type { OperationOrchestrator } from '@/src/operations/operation-orchestrator';
import { AUTH_CANCEL_REASONS } from '@/src/schemas/auth-request';
import { UuidSchema } from '@/src/schemas/common';

/** 認証画面の接続名。これ以外の名前の接続は扱わない */
export const AUTH_REQUEST_PORT_NAME = 'drive-guard.auth-request';

/** 認証画面の URL に付ける認証要求 ID のクエリ名 */
export const AUTH_REQUEST_ID_PARAM = 'requestId';

/** ポート通信のログイベント名 */
export const AUTH_PORT_EVENTS = {
	rejectedConnection: 'auth_port.connection_rejected',
	rejectedMessage: 'auth_port.message_rejected',
	failed: 'auth_port.request_failed',
} as const;

/** `runtime.Port` のうち使う部分。単体テストではフェイクに差し替える */
export type AuthPort = {
	readonly name: string;
	readonly sender?: unknown;
	postMessage(message: unknown): void;
	readonly onMessage: { addListener(listener: (message: unknown) => void): void };
	readonly onDisconnect: { addListener(listener: () => void): void };
	disconnect(): void;
};

const requestShape = { id: UuidSchema, requestId: UuidSchema };

/** 画面 → Service Worker の要求 */
export const AuthPortRequestSchema = z.discriminatedUnion('type', [
	z.strictObject({ ...requestShape, type: z.literal('LOAD') }),
	z.strictObject({ ...requestShape, type: z.literal('SUBMIT_PASSWORD'), password: z.string() }),
	z.strictObject({
		...requestShape,
		type: z.literal('CANCEL'),
		reason: z.enum(AUTH_CANCEL_REASONS),
	}),
]);
export type AuthPortRequest = z.infer<typeof AuthPortRequestSchema>;

/** Service Worker → 画面の応答。payload は画面側で AuthRequestViewSchema 等により検証する */
export const AuthPortResponseSchema = z.discriminatedUnion('ok', [
	z.strictObject({ id: UuidSchema, ok: z.literal(true), payload: z.unknown() }),
	z.strictObject({
		id: UuidSchema,
		ok: z.literal(false),
		errorCode: z.custom<ErrorCode>(isErrorCode),
	}),
]);
export type AuthPortResponse = z.infer<typeof AuthPortResponseSchema>;

/** 認証画面の URL（クエリに認証要求 ID を付ける） */
export const buildAuthPageUrl = (authPageUrl: string, requestId: string): string => {
	const url = new URL(authPageUrl);
	url.searchParams.set(AUTH_REQUEST_ID_PARAM, requestId);
	return url.toString();
};

/** 認証画面の URL から認証要求 ID を取り出す。不正な場合は null */
export const readAuthRequestId = (search: string): string | null => {
	const parsed = UuidSchema.safeParse(new URLSearchParams(search).get(AUTH_REQUEST_ID_PARAM));
	return parsed.success ? parsed.data : null;
};

export type PortAuthRequestGatewayDependencies = {
	/** 本番では `() => browser.runtime.connect({ name: AUTH_REQUEST_PORT_NAME })` */
	readonly connect: () => AuthPort;
	readonly requestId: string;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
};

/** 認証画面側のゲートウェイ。Service Worker への接続は最初の呼び出しで1回だけ行う */
export const createPortAuthRequestGateway = (
	deps: PortAuthRequestGatewayDependencies,
): AuthRequestGateway => {
	type Pending = { resolve: (payload: unknown) => void; reject: (error: unknown) => void };
	const pending = new Map<string, Pending>();
	let port: AuthPort | null = null;
	let disconnected = false;

	const rejectAll = (error: unknown) => {
		for (const entry of pending.values()) entry.reject(error);
		pending.clear();
	};

	const getPort = (): AuthPort => {
		if (port !== null) return port;
		const connected = deps.connect();
		connected.onMessage.addListener((message) => {
			const parsed = AuthPortResponseSchema.safeParse(message);
			if (!parsed.success) return;
			const entry = pending.get(parsed.data.id);
			if (entry === undefined) return;
			pending.delete(parsed.data.id);
			if (parsed.data.ok) {
				entry.resolve(parsed.data.payload);
			} else {
				entry.reject(new AppError(parsed.data.errorCode, '認証要求の処理に失敗しました'));
			}
		});
		connected.onDisconnect.addListener(() => {
			disconnected = true;
			rejectAll(new AppError('AUTH_VERIFICATION_FAILED', '認証要求の接続が切れました'));
		});
		port = connected;
		return connected;
	};

	const send = (
		request:
			| { readonly type: 'LOAD' }
			| { readonly type: 'SUBMIT_PASSWORD'; readonly password: string }
			| { readonly type: 'CANCEL'; readonly reason: (typeof AUTH_CANCEL_REASONS)[number] },
	): Promise<unknown> => {
		if (disconnected) {
			return Promise.reject(new AppError('AUTH_VERIFICATION_FAILED', '認証要求の接続が切れました'));
		}
		const id = deps.generateId();
		return new Promise((resolve, reject) => {
			pending.set(id, { resolve, reject });
			try {
				getPort().postMessage({ ...request, id, requestId: deps.requestId });
			} catch (error) {
				pending.delete(id);
				reject(error);
			}
		});
	};

	return {
		load: () => send({ type: 'LOAD' }),
		submitPassword: (password) => send({ type: 'SUBMIT_PASSWORD', password }),
		cancel: async (reason) => {
			await send({ type: 'CANCEL', reason });
		},
	};
};

export type AuthRequestPortServerDependencies = {
	readonly orchestrator: Pick<
		OperationOrchestrator,
		'loadAuthRequest' | 'submitPassword' | 'cancelAuthentication'
	>;
	/** 本拡張機能の ID（`runtime.id`） */
	readonly extensionId: string;
	/** 認証画面の URL（`runtime.getURL('/auth.html')`）。クエリは含めない */
	readonly authPageUrl: string;
	readonly logger: Logger;
	/** 切断時のキャンセルなど、応答で返せない失敗の通知先 */
	readonly onError: (error: unknown) => void;
};

const PortSenderSchema = z.looseObject({ id: z.string(), url: z.string() });

export type AuthRequestPortServer = {
	/** `runtime.onConnect` に渡す。対象外の接続名は無視する */
	handleConnect(port: AuthPort): void;
};

export const createAuthRequestPortServer = (
	deps: AuthRequestPortServerDependencies,
): AuthRequestPortServer => {
	const { orchestrator, logger, onError } = deps;
	const expectedPage = new URL(deps.authPageUrl);

	const isAuthPage = (sender: unknown): boolean => {
		const parsed = PortSenderSchema.safeParse(sender);
		if (!parsed.success || parsed.data.id !== deps.extensionId || !URL.canParse(parsed.data.url)) {
			return false;
		}
		const url = new URL(parsed.data.url);
		return url.origin === expectedPage.origin && url.pathname === expectedPage.pathname;
	};

	const logRejected = (event: string, reason: string, issuePaths: readonly string[] = []) =>
		logger
			.log({
				level: 'WARN',
				category: 'SECURITY',
				event,
				message: '認証画面との通信で不正な要求を拒否しました',
				result: 'BLOCKED',
				errorCode: 'AUTH_VERIFICATION_FAILED',
				context: { reason, issuePaths: [...issuePaths] },
			})
			.then(() => undefined);

	const handleConnect = (port: AuthPort): void => {
		if (port.name !== AUTH_REQUEST_PORT_NAME) return;
		if (!isAuthPage(port.sender)) {
			port.disconnect();
			logRejected(AUTH_PORT_EVENTS.rejectedConnection, 'untrusted_sender').catch(onError);
			return;
		}

		let connected = true;
		/** この接続で扱う認証要求。最初の要求で決まる */
		let boundRequestId: string | null = null;

		const respond = (response: AuthPortResponse) => {
			if (connected) port.postMessage(response);
		};

		const handle = async (request: AuthPortRequest): Promise<unknown> => {
			switch (request.type) {
				case 'LOAD': {
					const view = await orchestrator.loadAuthRequest(request.requestId);
					if (view === null) {
						throw new AppError('GRANT_EXPIRED', 'Authentication request is not available');
					}
					return view;
				}
				case 'SUBMIT_PASSWORD':
					return orchestrator.submitPassword(request.requestId, request.password);
				case 'CANCEL':
					await orchestrator.cancelAuthentication(request.requestId, request.reason);
					return null;
			}
		};

		port.onMessage.addListener((message) => {
			const parsed = AuthPortRequestSchema.safeParse(message);
			if (!parsed.success) {
				// 値にはパスワードが含まれうるため、不正な項目名だけを記録する
				const id = z.looseObject({ id: UuidSchema }).safeParse(message);
				logRejected(AUTH_PORT_EVENTS.rejectedMessage, 'invalid_message', toIssuePaths(parsed.error))
					.then(() => {
						if (id.success) {
							respond({ id: id.data.id, ok: false, errorCode: 'AUTH_VERIFICATION_FAILED' });
						}
					})
					.catch(onError);
				return;
			}
			const request = parsed.data;
			if (boundRequestId !== null && boundRequestId !== request.requestId) {
				logRejected(AUTH_PORT_EVENTS.rejectedMessage, 'request_mismatch')
					.then(() => {
						respond({ id: request.id, ok: false, errorCode: 'AUTH_VERIFICATION_FAILED' });
					})
					.catch(onError);
				return;
			}
			boundRequestId = request.requestId;
			handle(request)
				.then((payload) => {
					respond({ id: request.id, ok: true, payload });
				})
				.catch(async (error: unknown) => {
					const errorCode = normalizeError(error).code;
					await logger.log({
						level: 'WARN',
						category: 'AUTH',
						event: AUTH_PORT_EVENTS.failed,
						message: '認証画面からの要求を処理できませんでした',
						result: 'FAILURE',
						error,
						context: { requestType: request.type },
					});
					respond({ id: request.id, ok: false, errorCode });
				})
				.catch(onError);
		});

		port.onDisconnect.addListener(() => {
			connected = false;
			if (boundRequestId !== null) {
				// 認証済み・終了済みの操作では何もしない（cancelAuthentication 側で判定する）
				orchestrator.cancelAuthentication(boundRequestId, 'WINDOW_CLOSED').catch(onError);
			}
		});
	};

	return { handleConnect };
};
