/**
 * 受信したメッセージ（要求）の検証（要件 14.4）。
 *
 * 封筒 → メッセージ種別 → 種別ごとの payload の順に Zod で検証し、拒否理由を区別して返す。
 * 副作用のない純粋関数。
 */
import { z } from 'zod';
import { type TraceContext, TraceContextSchema } from '@/src/logging/trace-context';
import {
	isMessageType,
	MESSAGE_CHANNEL,
	MESSAGE_PROTOCOL_VERSION,
	type MessageFailureReason,
	type MessageType,
	REQUEST_SCHEMAS,
	type RequestMessage,
} from '@/src/messaging/message-contract';
import { UuidSchema } from '@/src/schemas/common';

/** 種別を問わない封筒の形 */
const EnvelopeSchema = z.strictObject({
	channel: z.literal(MESSAGE_CHANNEL),
	version: z.literal(MESSAGE_PROTOCOL_VERSION),
	type: z.string(),
	operationId: UuidSchema,
	trace: TraceContextSchema,
	payload: z.unknown(),
});

/** ログに記録する不正箇所の最大件数 */
export const MAX_ISSUE_PATHS = 10;

export type MessageParseResult =
	| { readonly ok: true; readonly message: RequestMessage }
	| {
			readonly ok: false;
			readonly reason: MessageFailureReason;
			/** 種別が既知の場合のみ設定する */
			readonly type: MessageType | null;
			/** 不正なフィールドのパス。値には機密情報が含まれうるため、パスだけを返す */
			readonly issuePaths: readonly string[];
	  };

/** 追跡情報。メッセージ全体が不正でも、形式が正しければ拒否ログの関連付けに使う */
export type MessageCorrelation = {
	readonly operationId: string | null;
	readonly trace: TraceContext | null;
};

/** Zod の検証エラーから不正箇所のパスを取り出す（値は含めない） */
export const toIssuePaths = (error: z.ZodError): string[] =>
	error.issues.slice(0, MAX_ISSUE_PATHS).map((issue) => issue.path.join('.') || '(root)');

export function parseRequestMessage(raw: unknown): MessageParseResult {
	const envelope = EnvelopeSchema.safeParse(raw);
	if (!envelope.success) {
		return {
			ok: false,
			reason: 'INVALID_ENVELOPE',
			type: null,
			issuePaths: toIssuePaths(envelope.error),
		};
	}
	const { type } = envelope.data;
	if (!isMessageType(type)) {
		return { ok: false, reason: 'UNKNOWN_TYPE', type: null, issuePaths: ['type'] };
	}
	const message = REQUEST_SCHEMAS[type].safeParse(raw);
	if (!message.success) {
		return {
			ok: false,
			reason: 'INVALID_PAYLOAD',
			type,
			issuePaths: toIssuePaths(message.error),
		};
	}
	return { ok: true, message: message.data };
}

/** 不正なメッセージから、形式が正しい operationId・trace だけを取り出す */
export function extractCorrelation(raw: unknown): MessageCorrelation {
	if (typeof raw !== 'object' || raw === null) {
		return { operationId: null, trace: null };
	}
	const operationId = UuidSchema.safeParse(Reflect.get(raw, 'operationId'));
	const trace = TraceContextSchema.safeParse(Reflect.get(raw, 'trace'));
	return {
		operationId: operationId.success ? operationId.data : null,
		trace: trace.success ? trace.data : null,
	};
}
