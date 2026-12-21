import { z } from 'zod';
import { UuidSchema } from '@/src/schemas/common';

/**
 * 処理の追跡に使う Trace ID・Span ID・親 Span ID（要件 FR-033）。
 * Content Script・Service Worker・認証画面の間で受け渡せるよう、プレーンなオブジェクトにする。
 */
export const TraceContextSchema = z.object({
	traceId: UuidSchema,
	spanId: UuidSchema,
	parentSpanId: UuidSchema.nullable(),
});
export type TraceContext = z.infer<typeof TraceContextSchema>;

/** ID 生成関数。本番では `crypto.randomUUID`、テストでは固定値を返す関数を渡す */
export type GenerateId = () => string;

/** 新しい一連の操作として、Trace ID とルート Span ID を発行する */
export const createRootTraceContext = (generateId: GenerateId): TraceContext => ({
	traceId: generateId(),
	spanId: generateId(),
	parentSpanId: null,
});

/** 親と同じ Trace ID を引き継ぎ、新しい Span ID を発行した子コンテキストを返す */
export const createChildTraceContext = (
	parent: TraceContext,
	generateId: GenerateId,
): TraceContext => ({
	traceId: parent.traceId,
	spanId: generateId(),
	parentSpanId: parent.spanId,
});
