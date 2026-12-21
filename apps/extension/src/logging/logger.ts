import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import { buildLogContext, type LogContext } from '@/src/logging/log-context';
import type { LogSink } from '@/src/logging/log-sink';
import { sanitizeErrorMessage, sanitizeStackTrace, sanitizeText } from '@/src/logging/sanitize';
import {
	createChildTraceContext,
	createRootTraceContext,
	type GenerateId,
	type TraceContext,
} from '@/src/logging/trace-context';
import type { LogCategory, LogLevel, OperationType, ResultType } from '@/src/schemas/enums';
import { type LogEntry, LogEntrySchema } from '@/src/schemas/log-entry';

/**
 * 共通 Logger（要件 8章、FR-025・FR-033・FR-034）。
 *
 * LogEntry の生成、サニタイズ、Zod スキーマ検証、Trace/Span の管理を行い、注入された LogSink に保存する。
 * ログレベルによる記録の停止は行わない（表示フィルターは表示側の責務、要件 8.3）。
 */

/** LogEntry のスキーマバージョン（要件 12.9） */
export const LOG_ENTRY_SCHEMA_VERSION = 1;

/** message の最大長。超えた分は切り詰める */
export const MAX_LOG_MESSAGE_LENGTH = 2000;

export type LoggerDependencies = {
	/** ログを出力するモジュール名（例: `protection`） */
	readonly module: string;
	readonly sink: LogSink;
	/** 拡張機能のバージョン（manifest の version） */
	readonly extensionVersion: string;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: GenerateId;
};

/** LogEntry の生成に使う共通の入力 */
type LogFields = {
	readonly level: LogLevel;
	readonly category: LogCategory;
	readonly event: string;
	readonly message: string;
	readonly operationId?: string | null;
	readonly accountId?: string | null;
	readonly resourceIds?: readonly string[];
	readonly operation?: OperationType | null;
	/** 追加コンテキスト。`buildLogContext` で許可リストに基づき構築したもの */
	readonly context?: LogContext;
};

/** エラー情報の入力。error は `normalizeError` で正規化し、サニタイズしてから保存する */
type ErrorFields = {
	readonly error?: unknown;
	/** error からエラーコードを特定できない場合に使うコード */
	readonly errorCode?: ErrorCode;
};

export type LogInput = LogFields &
	ErrorFields & {
		/** 結果種別。呼び出し側が必ず明示する（成功を自動で記録しない、要件 FR-034） */
		readonly result: ResultType;
		readonly trace?: TraceContext | null;
		readonly durationMs?: number | null;
	};

export type SpanStartInput = LogFields & {
	/** 親の Trace/Span。省略時は新しい Trace を開始する */
	readonly parent?: TraceContext | null;
};

export type SpanEndInput = ErrorFields & {
	/** 終了時の結果種別。必ず明示する。STARTED は指定できない */
	readonly result: Exclude<ResultType, 'STARTED'>;
	readonly level: LogLevel;
	readonly message: string;
	readonly resourceIds?: readonly string[];
	readonly context?: LogContext;
};

export type Span = {
	/** 子 Span の親や、他コンテキストへの受け渡しに使う */
	readonly context: TraceContext;
	/** 終了ログを記録する。durationMs は開始からの経過時間。2回目以降の呼び出しは reject する */
	end(input: SpanEndInput): Promise<LogEntry>;
};

export type Logger = {
	/** LogEntry を生成し、検証・サニタイズして保存する */
	log(input: LogInput): Promise<LogEntry>;
	/** 新しい Trace を開始する（ログは記録しない） */
	startTrace(): TraceContext;
	/** Span を開始し、STARTED のログを記録する */
	startSpan(input: SpanStartInput): Promise<Span>;
};

type ErrorDetails = Pick<LogEntry, 'errorCode' | 'errorMessage' | 'stackTrace'>;

const toErrorDetails = ({ error, errorCode }: ErrorFields): ErrorDetails => {
	if (error === undefined) {
		return { errorCode: errorCode ?? null, errorMessage: null, stackTrace: null };
	}
	const normalized = normalizeError(error, { fallbackCode: errorCode });
	const message =
		normalized.name === null ? normalized.message : `${normalized.name}: ${normalized.message}`;
	return {
		errorCode: normalized.code,
		errorMessage: sanitizeErrorMessage(message),
		stackTrace: normalized.stack === null ? null : sanitizeStackTrace(normalized.stack),
	};
};

/** 呼び出し側で構築済みのコンテキストも、保存前に機密キーの除外と値のサニタイズを再度行う */
const sanitizeContext = (context: LogContext | undefined): LogContext =>
	context === undefined ? {} : buildLogContext(context, Object.keys(context));

const validate = (candidate: LogEntry): LogEntry => {
	const parsed = LogEntrySchema.safeParse(candidate);
	if (!parsed.success) {
		// 値には機密情報が含まれうるため、不正なフィールド名だけを記録する
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError('LOG_PERSIST_FAILED', `Invalid log entry: ${paths.join(', ')}`);
	}
	if (parsed.data.result === 'SUCCESS' && parsed.data.errorCode !== null) {
		throw new AppError('LOG_PERSIST_FAILED', 'Invalid log entry: SUCCESS with error');
	}
	return parsed.data;
};

export const createLogger = (deps: LoggerDependencies): Logger => {
	const { module, sink, extensionVersion, now, generateId } = deps;

	const log = async (input: LogInput): Promise<LogEntry> => {
		const entry = validate({
			id: generateId(),
			schemaVersion: LOG_ENTRY_SCHEMA_VERSION,
			timestamp: new Date(now()).toISOString(),
			level: input.level,
			category: input.category,
			event: input.event,
			message: sanitizeText(input.message, MAX_LOG_MESSAGE_LENGTH),
			module,
			traceId: input.trace?.traceId ?? null,
			spanId: input.trace?.spanId ?? null,
			parentSpanId: input.trace?.parentSpanId ?? null,
			operationId: input.operationId ?? null,
			accountId: input.accountId ?? null,
			resourceIds: [...(input.resourceIds ?? [])],
			operation: input.operation ?? null,
			result: input.result,
			durationMs: input.durationMs ?? null,
			...toErrorDetails(input),
			extensionVersion,
			context: sanitizeContext(input.context),
		});
		await sink.write(entry);
		return entry;
	};

	const startSpan = async (input: SpanStartInput): Promise<Span> => {
		const { parent, ...fields } = input;
		const context =
			parent === undefined || parent === null
				? createRootTraceContext(generateId)
				: createChildTraceContext(parent, generateId);
		const startedAt = now();
		await log({ ...fields, result: 'STARTED', trace: context });

		let ended = false;
		const end = async (endInput: SpanEndInput): Promise<LogEntry> => {
			if (ended) {
				throw new AppError('LOG_PERSIST_FAILED', 'Span already ended');
			}
			ended = true;
			return log({
				...fields,
				...endInput,
				resourceIds: endInput.resourceIds ?? fields.resourceIds,
				context: endInput.context ?? fields.context,
				trace: context,
				// 時刻が巻き戻った場合でも負の値を保存しない
				durationMs: Math.max(0, now() - startedAt),
			});
		};
		return { context, end };
	};

	return {
		log,
		startTrace: () => createRootTraceContext(generateId),
		startSpan,
	};
};
