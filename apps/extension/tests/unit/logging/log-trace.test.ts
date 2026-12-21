import { buildTraceTimeline, collectTraceEntries } from '@/src/logging/log-trace';
import type { LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';
import { FakeLogQuerySource } from '../helpers/fake-log-query-source';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

const TRACE = uuid(900);
const ROOT = uuid(901);
const CHILD = uuid(902);
const GRANDCHILD = uuid(903);
const SIBLING = uuid(904);

/** 同じ Trace のログ。ms は 2026-01-01T00:00:00Z からの経過ミリ秒 */
const traceEntry = (
	n: number,
	ms: number,
	spanId: string | null,
	parentSpanId: string | null,
	overrides: Partial<LogEntry> = {},
): LogEntry =>
	logEntry(n, {
		timestamp: new Date(Date.parse('2026-01-01T00:00:00.000Z') + ms).toISOString(),
		traceId: TRACE,
		spanId,
		parentSpanId,
		event: `step.${n}`,
		...overrides,
	});

const summarize = (entries: readonly LogEntry[]) =>
	buildTraceTimeline(entries).map((row) => [row.entry.event, row.depth, row.offsetMs]);

describe('buildTraceTimeline（操作トレース、FR-039）', () => {
	it('ログがなければ空を返す', () => {
		expect(buildTraceTimeline([])).toEqual([]);
	});

	it('Span の親子関係を階層にし、時系列に並べて Trace 開始からの経過時間を付ける', () => {
		// 入力の順序に依存しないよう、わざと順不同で渡す
		const entries = [
			traceEntry(6, 50, ROOT, null, { durationMs: 50 }),
			traceEntry(3, 20, GRANDCHILD, CHILD),
			traceEntry(1, 0, ROOT, null),
			traceEntry(5, 40, SIBLING, ROOT),
			traceEntry(2, 10, CHILD, ROOT),
			traceEntry(4, 30, CHILD, ROOT, { durationMs: 20 }),
		];
		expect(summarize(entries)).toEqual([
			['step.1', 0, 0],
			['step.2', 1, 10],
			['step.3', 2, 20],
			['step.4', 1, 30],
			['step.5', 1, 40],
			['step.6', 0, 50],
		]);
	});

	it('Span ID のないログと、親 Span が見つからない Span はルートとして扱う', () => {
		const entries = [
			traceEntry(1, 0, null, null),
			traceEntry(2, 5, CHILD, uuid(999)),
			traceEntry(3, 8, GRANDCHILD, CHILD),
			traceEntry(4, 12, null, null),
		];
		expect(summarize(entries)).toEqual([
			['step.1', 0, 0],
			['step.2', 0, 5],
			['step.3', 1, 8],
			['step.4', 0, 12],
		]);
	});

	it('同時刻のログは id 順に並べる', () => {
		const entries = [traceEntry(2, 0, null, null), traceEntry(1, 0, null, null)];
		expect(summarize(entries).map(([event]) => event)).toEqual(['step.1', 'step.2']);
	});

	it('親子関係が循環していても、すべてのログを1回ずつ出力する', () => {
		const entries = [
			traceEntry(1, 0, CHILD, GRANDCHILD),
			traceEntry(2, 10, GRANDCHILD, CHILD),
			traceEntry(3, 20, SIBLING, SIBLING),
		];
		const rows = summarize(entries);
		expect(rows).toHaveLength(3);
		expect(rows).toEqual([
			['step.1', 0, 0],
			['step.2', 1, 10],
			['step.3', 0, 20],
		]);
	});
});

describe('collectTraceEntries', () => {
	const sameTrace = (count: number) =>
		Array.from({ length: count }, (_, i) => traceEntry(i + 1, i, null, null));

	it('同じ Trace ID のログだけをページ単位で取得する', async () => {
		const source = new FakeLogQuerySource([...sameTrace(5), logEntry(50, { traceId: uuid(950) })]);
		const result = await collectTraceEntries(source, TRACE, { pageSize: 2 });
		expect(result.truncated).toBe(false);
		expect(result.entries.map((entry) => entry.event).sort()).toEqual([
			'step.1',
			'step.2',
			'step.3',
			'step.4',
			'step.5',
		]);
		expect(source.requests.map(({ offset, limit }) => [offset, limit])).toEqual([
			[0, 2],
			[2, 2],
			[4, 2],
		]);
		expect(source.requests.every((request) => request.filter.traceId === TRACE)).toBe(true);
	});

	it('上限に達したら取得を止め、一部だけであることを示す', async () => {
		const source = new FakeLogQuerySource(sameTrace(7));
		const result = await collectTraceEntries(source, TRACE, { pageSize: 3, maxEntries: 5 });
		expect(result.truncated).toBe(true);
		expect(result.entries).toHaveLength(5);
		expect(source.requests.map(({ limit }) => limit)).toEqual([3, 2]);
	});

	it('取得に失敗した場合は reject する', async () => {
		const source = new FakeLogQuerySource(sameTrace(1));
		const failure = new Error('読み込み失敗');
		source.failure = failure;
		await expect(collectTraceEntries(source, TRACE)).rejects.toBe(failure);
	});
});
