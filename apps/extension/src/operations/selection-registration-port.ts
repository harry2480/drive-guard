/**
 * ポップアップ（UI-002）と Service Worker をつなぐ、選択中のリソースの登録用のポート通信（要件 FR-002、14.4）。
 *
 * - 保護ルールの更新は Service Worker の単一の経路から行うため、ポップアップは確認と選択だけを担う
 * - Service Worker は送信元が本拡張機能のポップアップであることを検証し、それ以外の接続は切断する
 * - 読み取った内容は接続ごとに Service Worker 側で保持し、登録には最後に読み取った内容だけを使う
 */
import { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import { type ErrorCode, isErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import { toIssuePaths } from '@/src/messaging/parse-message';
import type { AuthPort } from '@/src/operations/auth-request-port';
import {
	type SelectionChoice,
	SelectionChoiceSchema,
	type SelectionRegistrationResult,
	SelectionRegistrationResultSchema,
	type SelectionRegistrationService,
	type SelectionSnapshot,
	type SelectionView,
	SelectionViewSchema,
} from '@/src/operations/selection-registration-service';
import { UuidSchema } from '@/src/schemas/common';

/** 接続名。これ以外の名前の接続は扱わない */
export const SELECTION_REGISTRATION_PORT_NAME = 'drive-guard.selection-registration';

export const SELECTION_PORT_EVENTS = {
	rejected: 'selection_port.rejected',
	failed: 'selection_port.request_failed',
} as const;

const RequestSchema = z.discriminatedUnion('type', [
	z.strictObject({
		id: UuidSchema,
		type: z.literal('LOAD'),
		tabId: z.number().int().nonnegative(),
	}),
	z.strictObject({
		id: UuidSchema,
		type: z.literal('REGISTER'),
		choices: z.array(SelectionChoiceSchema).min(1),
	}),
]);
type Request = z.infer<typeof RequestSchema>;

const ResponseSchema = z.discriminatedUnion('ok', [
	z.strictObject({ id: UuidSchema, ok: z.literal(true), payload: z.unknown() }),
	z.strictObject({
		id: UuidSchema,
		ok: z.literal(false),
		errorCode: z.custom<ErrorCode>(isErrorCode),
	}),
]);
type Response = z.infer<typeof ResponseSchema>;

/** ポップアップが使う境界。テストではフェイクに差し替える */
export type SelectionRegistrationGateway = {
	/** 表示中のタブで選択中のリソースを読み取る */
	load(): Promise<SelectionView>;
	/** 最後に読み取った内容から登録する */
	register(choices: readonly SelectionChoice[]): Promise<SelectionRegistrationResult[]>;
};

export type SelectionRegistrationGatewayDependencies = {
	/** 本番では `() => browser.runtime.connect({ name: SELECTION_REGISTRATION_PORT_NAME })` */
	readonly connect: () => AuthPort;
	/** ポップアップを開いたウィンドウの表示中のタブの ID。取得できない場合は null */
	readonly getActiveTabId: () => Promise<number | null>;
	readonly generateId: () => string;
};

export const createSelectionRegistrationGateway = (
	deps: SelectionRegistrationGatewayDependencies,
): SelectionRegistrationGateway => {
	type Pending = { resolve: (payload: unknown) => void; reject: (error: unknown) => void };
	const pending = new Map<string, Pending>();
	let port: AuthPort | null = null;

	const getPort = (): AuthPort => {
		if (port !== null) return port;
		const connected = deps.connect();
		connected.onMessage.addListener((message) => {
			const parsed = ResponseSchema.safeParse(message);
			if (!parsed.success) return;
			const entry = pending.get(parsed.data.id);
			if (entry === undefined) return;
			pending.delete(parsed.data.id);
			if (parsed.data.ok) {
				entry.resolve(parsed.data.payload);
			} else {
				entry.reject(new AppError(parsed.data.errorCode, '選択中のリソースを処理できませんでした'));
			}
		});
		connected.onDisconnect.addListener(() => {
			// Service Worker の停止等で切れた場合は、次の要求で接続し直す
			port = null;
			for (const entry of pending.values()) {
				entry.reject(new AppError('PROCESS_INTERRUPTED', 'Service Worker との接続が切れました'));
			}
			pending.clear();
		});
		port = connected;
		return connected;
	};

	const send = (
		request:
			| { readonly type: 'LOAD'; readonly tabId: number }
			| { readonly type: 'REGISTER'; readonly choices: readonly SelectionChoice[] },
	): Promise<unknown> => {
		const id = deps.generateId();
		return new Promise((resolve, reject) => {
			pending.set(id, { resolve, reject });
			try {
				getPort().postMessage({ ...request, id });
			} catch (error) {
				pending.delete(id);
				reject(error);
			}
		});
	};

	return {
		load: async () => {
			const tabId = await deps.getActiveTabId();
			if (tabId === null) return { status: 'UNAVAILABLE', reason: 'UNREACHABLE' };
			return SelectionViewSchema.parse(await send({ type: 'LOAD', tabId }));
		},
		register: async (choices) =>
			z.array(SelectionRegistrationResultSchema).parse(await send({ type: 'REGISTER', choices })),
	};
};

export type SelectionRegistrationPortServerDependencies = {
	readonly service: SelectionRegistrationService;
	/** 本拡張機能の ID（`runtime.id`） */
	readonly extensionId: string;
	/** ポップアップの URL（`runtime.getURL('/popup.html')`） */
	readonly popupUrl: string;
	readonly logger: Logger;
	/** 応答で返せない失敗の通知先 */
	readonly onError: (error: unknown) => void;
};

const PortSenderSchema = z.looseObject({ id: z.string(), url: z.string() });

export const createSelectionRegistrationPortServer = (
	deps: SelectionRegistrationPortServerDependencies,
): {
	/** `runtime.onConnect` に渡す。対象外の接続名は無視する */
	handleConnect(port: AuthPort): void;
} => {
	const { service, logger, onError } = deps;
	const popup = new URL(deps.popupUrl);

	const isPopup = (sender: unknown): boolean => {
		const parsed = PortSenderSchema.safeParse(sender);
		if (!parsed.success || parsed.data.id !== deps.extensionId || !URL.canParse(parsed.data.url)) {
			return false;
		}
		const url = new URL(parsed.data.url);
		return (
			url.protocol === popup.protocol && url.host === popup.host && url.pathname === popup.pathname
		);
	};

	const logRejected = (reason: string, issuePaths: readonly string[] = []) =>
		logger.log({
			level: 'WARN',
			category: 'SECURITY',
			event: SELECTION_PORT_EVENTS.rejected,
			message: '保護対象の登録に関する不正な要求を拒否しました',
			result: 'BLOCKED',
			errorCode: 'RESOURCE_UNRESOLVED',
			context: { reason, issuePaths: [...issuePaths] },
		});

	const handleConnect = (port: AuthPort): void => {
		if (port.name !== SELECTION_REGISTRATION_PORT_NAME) return;
		if (!isPopup(port.sender)) {
			port.disconnect();
			logRejected('untrusted_sender').catch(onError);
			return;
		}

		let connected = true;
		let snapshot: SelectionSnapshot | null = null;
		const respond = (response: Response) => {
			if (connected) port.postMessage(response);
		};

		const handle = async (request: Request): Promise<unknown> => {
			if (request.type === 'LOAD') {
				snapshot = null;
				const loaded = await service.load(request.tabId);
				snapshot = loaded.snapshot;
				return loaded.view;
			}
			if (snapshot === null) {
				throw new AppError('RESOURCE_UNRESOLVED', 'Selection has not been read');
			}
			// 同じ読み取り内容での二重送信を受け付けない
			const current = snapshot;
			snapshot = null;
			return service.register(current, request.choices);
		};

		port.onMessage.addListener((message) => {
			const parsed = RequestSchema.safeParse(message);
			if (!parsed.success) {
				const id = z.looseObject({ id: UuidSchema }).safeParse(message);
				if (id.success) {
					respond({ id: id.data.id, ok: false, errorCode: 'RESOURCE_UNRESOLVED' });
				}
				logRejected('invalid_message', toIssuePaths(parsed.error)).catch(onError);
				return;
			}
			const request = parsed.data;
			handle(request)
				.then((payload) => respond({ id: request.id, ok: true, payload }))
				.catch(async (error: unknown) => {
					respond({ id: request.id, ok: false, errorCode: normalizeError(error).code });
					await logger.log({
						level: 'ERROR',
						category: 'CONFIG',
						event: SELECTION_PORT_EVENTS.failed,
						message: '選択中のリソースの要求を処理できませんでした',
						result: 'FAILURE',
						error,
						context: { requestType: request.type },
					});
				})
				.catch(onError);
		});
		port.onDisconnect.addListener(() => {
			connected = false;
			snapshot = null;
		});
	};

	return { handleConnect };
};
