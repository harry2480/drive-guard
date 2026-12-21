/**
 * メッセージ送信元の検証（要件 14.4）。
 *
 * Content Script からのメッセージについて、ブラウザが付与する送信元情報（`runtime.MessageSender`）を検証する。
 * メッセージ本文の自己申告は使わない。tabs 権限なしで得られる値（tab.id・frameId・documentId・url・origin）だけを使う。
 * 副作用のない純粋関数。判定できない場合は拒否する（Fail Closed）。
 */
import { z } from 'zod';
import { CONTENT_SCRIPT_MATCHES } from '@/src/config/manifest-permissions';
import type { MessageFailureReason } from '@/src/messaging/message-contract';

/** Content Script が動作するオリジン。manifest の matches（`https://drive.google.com/*`）から導く */
export const CONTENT_SCRIPT_ORIGINS: readonly string[] = CONTENT_SCRIPT_MATCHES.map(
	(pattern) => new URL(pattern.replace(/\*$/, '')).origin,
);

/** `runtime.MessageSender` のうち検証に使う項目 */
const MessageSenderSchema = z.object({
	id: z.string().optional(),
	tab: z.object({ id: z.number().optional() }).loose().optional(),
	frameId: z.number().optional(),
	documentId: z.string().optional(),
	documentLifecycle: z.string().optional(),
	url: z.string().optional(),
	origin: z.string().optional(),
});

/** 検証済みの送信元。以降の処理ではこの値をタブ・ドキュメントの正として使う */
export type VerifiedSender = {
	readonly tabId: number;
	readonly frameId: number;
	readonly documentId: string;
	readonly origin: string;
	readonly url: string;
};

export type SenderVerificationPolicy = {
	/** 本拡張機能の ID（`runtime.id`） */
	readonly extensionId: string;
	/** 送信を許可するオリジン（例: `https://drive.google.com`） */
	readonly allowedOrigins: readonly string[];
};

export type SenderVerificationResult =
	| { readonly ok: true; readonly sender: VerifiedSender }
	| { readonly ok: false; readonly reason: MessageFailureReason };

/** トップレベルフレームの frameId */
const TOP_FRAME_ID = 0;

const reject = (reason: MessageFailureReason): SenderVerificationResult => ({ ok: false, reason });

const parseOrigin = (url: string): string | null => {
	if (!URL.canParse(url)) {
		return null;
	}
	return new URL(url).origin;
};

export function verifySender(
	sender: unknown,
	policy: SenderVerificationPolicy,
): SenderVerificationResult {
	const parsed = MessageSenderSchema.safeParse(sender);
	if (!parsed.success) {
		return reject('INVALID_SENDER');
	}
	const { id, tab, frameId, documentId, documentLifecycle, url, origin } = parsed.data;

	if (policy.extensionId === '' || id !== policy.extensionId) {
		return reject('UNTRUSTED_EXTENSION');
	}

	// タブ外（拡張機能ページ等）や TAB_ID_NONE（-1）からの送信は Content Script ではない
	const tabId = tab?.id;
	if (tabId === undefined || !Number.isInteger(tabId) || tabId < 0) {
		return reject('MISSING_TAB');
	}

	// Content Script はトップレベルフレームでのみ動作する（allFrames を使わない）
	if (frameId !== TOP_FRAME_ID) {
		return reject('UNTRUSTED_FRAME');
	}

	// プリレンダリング中・bfcache 内のドキュメントからのメッセージは受け付けない
	if (documentId === undefined || documentId === '') {
		return reject('UNTRUSTED_DOCUMENT');
	}
	if (documentLifecycle !== undefined && documentLifecycle !== 'active') {
		return reject('UNTRUSTED_DOCUMENT');
	}

	// url と origin の両方が許可オリジンと一致する場合のみ受け付ける
	const urlOrigin = url === undefined ? null : parseOrigin(url);
	if (
		url === undefined ||
		urlOrigin === null ||
		!policy.allowedOrigins.includes(urlOrigin) ||
		(origin !== undefined && origin !== urlOrigin)
	) {
		return reject('UNTRUSTED_ORIGIN');
	}

	return {
		ok: true,
		sender: { tabId, frameId, documentId, origin: urlOrigin, url },
	};
}
