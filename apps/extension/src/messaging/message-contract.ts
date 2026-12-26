/**
 * Content Script ⇔ Service Worker のメッセージ契約（要件 14.4、FR-033）。
 *
 * - メッセージ種別ごとに要求・応答の Zod スキーマを定義する
 * - すべてのメッセージは共通の封筒（channel・version・type・operationId・trace・payload）に入れて送る
 * - 封筒・payload は strict で検証し、未知のキーを含むメッセージを拒否する
 *   （送信元タブ・ドキュメント等を Web ページ側の自己申告で上書きさせない）
 * - 送信元（タブ・フレーム・ドキュメント）はメッセージ本文ではなく、ブラウザが付与する sender から得る
 */
import { z } from 'zod';
import { AccountObservationSchema } from '@/src/accounts/account-observation';
import { type ErrorCode, isErrorCode } from '@/src/errors/error-codes';
import { UNHANDLED_ERROR_KINDS } from '@/src/logging/global-error-handler';
import { MAX_ERROR_MESSAGE_LENGTH, MAX_STACK_TRACE_LENGTH } from '@/src/logging/sanitize';
import { type TraceContext, TraceContextSchema } from '@/src/logging/trace-context';
import { TargetResourceTypeSchema } from '@/src/protection/evaluate-protection';
import { IdentifierSchema, UuidSchema } from '@/src/schemas/common';
import { OperationTypeSchema, ProtectionStatusSchema, ResultTypeSchema } from '@/src/schemas/enums';

/** 本拡張機能のメッセージであることを示す識別子。他の拡張機能・ページのメッセージと区別する */
export const MESSAGE_CHANNEL = 'drive-guard';

/** メッセージ契約のバージョン。互換性のない変更を行った場合に上げる */
export const MESSAGE_PROTOCOL_VERSION = 1;

/** 表示中の画面種別（要件 10.2、10.4）。所属フォルダを判定できない画面を区別するために使う */
export const VIEW_TYPES = [
	'FOLDER',
	'MY_DRIVE',
	'SHARED_DRIVE',
	'SHARED_WITH_ME',
	'RECENT',
	'STARRED',
	'SEARCH',
	'TRASH',
	'OTHER',
] as const;
export const ViewTypeSchema = z.enum(VIEW_TYPES);
export type ViewType = z.infer<typeof ViewTypeSchema>;

/** 画面から取得した操作対象（要件 10.2）。ファイル本文は含めない（要件 14.7） */
export const OperationTargetSchema = z.strictObject({
	resourceId: IdentifierSchema,
	/** ショートカットは参照先とは別個のリソースとして扱う（要件 5.7） */
	resourceType: TargetResourceTypeSchema,
	name: z.string(),
});
export type OperationTarget = z.infer<typeof OperationTargetSchema>;

/** 画面から取得した表示中の位置情報（要件 10.2） */
export const ScreenContextSchema = z.strictObject({
	viewType: ViewTypeSchema,
	/** 現在表示中のフォルダの ID。画面から判定できない場合は null */
	currentFolderId: IdentifierSchema.nullable(),
	/** パンくずリストに表示される祖先フォルダの ID（直近の親から順） */
	breadcrumbIds: z.array(IdentifierSchema),
	/** パンくずリストがルートまで取得できたか */
	breadcrumbComplete: z.boolean(),
});
export type ScreenContext = z.infer<typeof ScreenContextSchema>;

const ErrorCodeSchema = z.custom<ErrorCode>(isErrorCode);

/** サニタイズ時に切り詰めた文字列には省略記号が付くため、上限に余裕を持たせる */
const TRUNCATION_MARGIN = 100;

/** 保護判定に基づく操作の扱い（要件 7.2） */
export const OPERATION_DECISIONS = ['ALLOW', 'REQUIRE_AUTH', 'DENY'] as const;
export const OperationDecisionSchema = z.enum(OPERATION_DECISIONS);
export type OperationDecision = z.infer<typeof OperationDecisionSchema>;

/**
 * メッセージ種別ごとの要求・応答 payload のスキーマ。
 * ここに定義していない種別のメッセージは受け付けない。
 */
export const MESSAGE_CONTRACTS = {
	/**
	 * 画面から取得したアカウント識別情報を Service Worker に渡し、送信元タブの操作中アカウントを識別させる（要件 FR-021）。
	 * タブは payload ではなく検証済みの sender から得る。応答は拡張機能が発行したアカウント ID で、
	 * 特定できない場合は null（Content Script は null のまま OPERATION_EVALUATE を送り、判定不能として拒否される）。
	 */
	ACCOUNT_IDENTIFY: {
		request: AccountObservationSchema,
		response: z.strictObject({
			accountId: UuidSchema.nullable(),
		}),
	},
	/** 検知した操作の保護判定を Service Worker に依頼する（要件 7.3 の 3〜13） */
	OPERATION_EVALUATE: {
		request: z.strictObject({
			operation: OperationTypeSchema,
			/** 画面から特定したアカウントの ID。特定できない場合は null（判定不能として扱う、FR-021） */
			accountId: IdentifierSchema.nullable(),
			targets: z.array(OperationTargetSchema).min(1),
			screen: ScreenContextSchema,
		}),
		response: z
			.strictObject({
				status: ProtectionStatusSchema,
				decision: OperationDecisionSchema,
			})
			// 保護状態を確定できない（UNKNOWN）操作は許可しない。所属フォルダを読み取れない画面からの削除は
			// 認証要求（REQUIRE_AUTH）になりうるが、それ以外の判定不能は DENY になる（要件 7.2、10.4）
			.refine((value) => value.status !== 'UNKNOWN' || value.decision !== 'ALLOW', {
				message: '保護状態を確定できない（UNKNOWN）操作は ALLOW にしてはならない',
				path: ['decision'],
			}),
	},
	/**
	 * 追加認証を終えた操作を再実行する前に、認証許可の消費を Service Worker に依頼する（要件 7.3 の 17〜18、FR-014）。
	 * operationId は OPERATION_EVALUATE と同じ値を使う。payload は再実行しようとしている操作の内容で、
	 * 認証時の内容・タブ・ドキュメント・アカウントと一致する場合だけ1回許可する。
	 * 認証許可そのもの（許可 ID）は Content Script に渡さない。
	 */
	OPERATION_EXECUTE: {
		request: z.strictObject({
			operation: OperationTypeSchema,
			accountId: IdentifierSchema.nullable(),
			targets: z.array(OperationTargetSchema).min(1),
			screen: ScreenContextSchema,
		}),
		response: z
			.strictObject({
				permitted: z.boolean(),
				errorCode: ErrorCodeSchema.nullable(),
			})
			.refine((value) => !value.permitted || value.errorCode === null, {
				message: '許可した応答にエラーコードを含めてはならない',
				path: ['errorCode'],
			}),
	},
	/** 操作の実行結果を Service Worker に報告する（要件 7.3 の 19、7.5） */
	OPERATION_RESULT: {
		request: z.strictObject({
			result: ResultTypeSchema.exclude(['STARTED']),
			resourceIds: z.array(IdentifierSchema),
		}),
		response: z.strictObject({
			recorded: z.boolean(),
		}),
	},
	/**
	 * Content Script で捕捉した未処理例外・未処理 Promise Rejection を報告する（要件 FR-032、AC-046）。
	 * Content Script はページのオリジンで動作するため、ログの永続保存は Service Worker で行う（要件 11.3）。
	 * 値は送信前にサニタイズし、受信側でも Logger が再度サニタイズする。
	 */
	ERROR_REPORT: {
		request: z.strictObject({
			kind: z.enum(UNHANDLED_ERROR_KINDS),
			errorCode: ErrorCodeSchema,
			errorName: z.string().max(200).nullable(),
			errorMessage: z.string().max(MAX_ERROR_MESSAGE_LENGTH + TRUNCATION_MARGIN),
			stackTrace: z
				.string()
				.max(MAX_STACK_TRACE_LENGTH + TRUNCATION_MARGIN)
				.nullable(),
		}),
		response: z.strictObject({
			recorded: z.boolean(),
		}),
	},
} as const satisfies Record<string, { request: z.ZodType; response: z.ZodType }>;

export type MessageType = keyof typeof MESSAGE_CONTRACTS;

export const MESSAGE_TYPES = Object.keys(MESSAGE_CONTRACTS) as MessageType[];

export const isMessageType = (value: unknown): value is MessageType =>
	typeof value === 'string' && Object.hasOwn(MESSAGE_CONTRACTS, value);

export type RequestPayload<T extends MessageType> = z.infer<
	(typeof MESSAGE_CONTRACTS)[T]['request']
>;
export type ResponsePayload<T extends MessageType> = z.infer<
	(typeof MESSAGE_CONTRACTS)[T]['response']
>;

/** 封筒の共通部分。操作識別子と Trace/Span をすべてのメッセージで伝搬する（FR-033） */
const envelopeShape = {
	channel: z.literal(MESSAGE_CHANNEL),
	version: z.literal(MESSAGE_PROTOCOL_VERSION),
	operationId: UuidSchema,
	trace: TraceContextSchema,
};

/** 種別ごとの要求メッセージのスキーマ */
export const REQUEST_SCHEMAS = {
	ACCOUNT_IDENTIFY: z.strictObject({
		...envelopeShape,
		type: z.literal('ACCOUNT_IDENTIFY'),
		payload: MESSAGE_CONTRACTS.ACCOUNT_IDENTIFY.request,
	}),
	OPERATION_EVALUATE: z.strictObject({
		...envelopeShape,
		type: z.literal('OPERATION_EVALUATE'),
		payload: MESSAGE_CONTRACTS.OPERATION_EVALUATE.request,
	}),
	OPERATION_EXECUTE: z.strictObject({
		...envelopeShape,
		type: z.literal('OPERATION_EXECUTE'),
		payload: MESSAGE_CONTRACTS.OPERATION_EXECUTE.request,
	}),
	OPERATION_RESULT: z.strictObject({
		...envelopeShape,
		type: z.literal('OPERATION_RESULT'),
		payload: MESSAGE_CONTRACTS.OPERATION_RESULT.request,
	}),
	ERROR_REPORT: z.strictObject({
		...envelopeShape,
		type: z.literal('ERROR_REPORT'),
		payload: MESSAGE_CONTRACTS.ERROR_REPORT.request,
	}),
} as const satisfies { [T in MessageType]: z.ZodType };

export type RequestMessage<T extends MessageType = MessageType> = {
	[K in T]: z.infer<(typeof REQUEST_SCHEMAS)[K]>;
}[T];

/** メッセージを拒否・失敗とした理由 */
export const MESSAGE_FAILURE_REASONS = [
	/** 送信元の拡張機能 ID が一致しない */
	'UNTRUSTED_EXTENSION',
	/** タブから送信されていない */
	'MISSING_TAB',
	/** トップレベルフレーム以外から送信された */
	'UNTRUSTED_FRAME',
	/** 送信元ドキュメントを特定できない、または有効なドキュメントでない */
	'UNTRUSTED_DOCUMENT',
	/** 送信元の URL・オリジンが Google Drive でない */
	'UNTRUSTED_ORIGIN',
	/** 送信元情報の形式が不正 */
	'INVALID_SENDER',
	/** 封筒（channel・version・operationId・trace 等）が不正 */
	'INVALID_ENVELOPE',
	/** 未知のメッセージ種別 */
	'UNKNOWN_TYPE',
	/** 種別ごとの payload が不正 */
	'INVALID_PAYLOAD',
	/** 受信側の処理が失敗した */
	'HANDLER_FAILED',
	/** 応答が契約に合わない */
	'INVALID_RESPONSE',
] as const;
export const MessageFailureReasonSchema = z.enum(MESSAGE_FAILURE_REASONS);
export type MessageFailureReason = z.infer<typeof MessageFailureReasonSchema>;

/** 失敗応答。operationId・trace は要求から読み取れた場合のみ設定する */
export const FailureResponseSchema = z.strictObject({
	ok: z.literal(false),
	operationId: UuidSchema.nullable(),
	trace: TraceContextSchema.nullable(),
	error: z.strictObject({
		reason: MessageFailureReasonSchema,
		errorCode: ErrorCodeSchema.nullable(),
	}),
});
export type FailureResponse = z.infer<typeof FailureResponseSchema>;

/** 失敗応答を作る。operationId・trace は読み取れた範囲で設定する */
export const createFailureResponse = (
	correlation: { readonly operationId: string | null; readonly trace: TraceContext | null },
	reason: MessageFailureReason,
	errorCode: ErrorCode | null = null,
): FailureResponse => ({
	ok: false,
	operationId: correlation.operationId,
	trace: correlation.trace,
	error: { reason, errorCode },
});

/** 成功応答の共通部分。要求の operationId・trace をそのまま返す */
const successShape = {
	ok: z.literal(true),
	operationId: UuidSchema,
	trace: TraceContextSchema,
};

/** 種別ごとの成功応答のスキーマ */
export const SUCCESS_RESPONSE_SCHEMAS = {
	ACCOUNT_IDENTIFY: z.strictObject({
		...successShape,
		type: z.literal('ACCOUNT_IDENTIFY'),
		payload: MESSAGE_CONTRACTS.ACCOUNT_IDENTIFY.response,
	}),
	OPERATION_EVALUATE: z.strictObject({
		...successShape,
		type: z.literal('OPERATION_EVALUATE'),
		payload: MESSAGE_CONTRACTS.OPERATION_EVALUATE.response,
	}),
	OPERATION_EXECUTE: z.strictObject({
		...successShape,
		type: z.literal('OPERATION_EXECUTE'),
		payload: MESSAGE_CONTRACTS.OPERATION_EXECUTE.response,
	}),
	OPERATION_RESULT: z.strictObject({
		...successShape,
		type: z.literal('OPERATION_RESULT'),
		payload: MESSAGE_CONTRACTS.OPERATION_RESULT.response,
	}),
	ERROR_REPORT: z.strictObject({
		...successShape,
		type: z.literal('ERROR_REPORT'),
		payload: MESSAGE_CONTRACTS.ERROR_REPORT.response,
	}),
} as const satisfies { [T in MessageType]: z.ZodType };

export type SuccessResponse<T extends MessageType = MessageType> = {
	[K in T]: z.infer<(typeof SUCCESS_RESPONSE_SCHEMAS)[K]>;
}[T];

export type MessageResponse<T extends MessageType = MessageType> =
	SuccessResponse<T> | FailureResponse;
