import {
	createChildTraceContext,
	createRootTraceContext,
	TraceContextSchema,
} from '@/src/logging/trace-context';
import { describe, expect, it } from 'vitest';

const sequentialIds = () => {
	let count = 0;
	return () => {
		count += 1;
		return `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`;
	};
};

describe('trace-context', () => {
	it('ルートのコンテキストは新しい Trace ID と Span ID を持ち、親 Span ID は null', () => {
		const root = createRootTraceContext(sequentialIds());
		expect(root).toEqual({
			traceId: '00000000-0000-4000-8000-000000000001',
			spanId: '00000000-0000-4000-8000-000000000002',
			parentSpanId: null,
		});
	});

	it('子のコンテキストは Trace ID を引き継ぎ、親の Span ID を親 Span ID にする', () => {
		const generateId = sequentialIds();
		const root = createRootTraceContext(generateId);
		const child = createChildTraceContext(root, generateId);
		const grandchild = createChildTraceContext(child, generateId);
		expect(child).toEqual({
			traceId: root.traceId,
			spanId: '00000000-0000-4000-8000-000000000003',
			parentSpanId: root.spanId,
		});
		expect(grandchild.traceId).toBe(root.traceId);
		expect(grandchild.parentSpanId).toBe(child.spanId);
	});

	it('crypto.randomUUID で発行したコンテキストはスキーマ検証を通る', () => {
		const generateId = () => crypto.randomUUID();
		const root = createRootTraceContext(generateId);
		const child = createChildTraceContext(root, generateId);
		expect(TraceContextSchema.safeParse(root).success).toBe(true);
		expect(TraceContextSchema.safeParse(child).success).toBe(true);
		expect(child.spanId).not.toBe(root.spanId);
	});

	it('他のコンテキストから受け取った不正な値はスキーマ検証で拒否する', () => {
		expect(
			TraceContextSchema.safeParse({ traceId: 'x', spanId: 'y', parentSpanId: null }).success,
		).toBe(false);
		expect(TraceContextSchema.safeParse({ traceId: crypto.randomUUID() }).success).toBe(false);
	});
});
