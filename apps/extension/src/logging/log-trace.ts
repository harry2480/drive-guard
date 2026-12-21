import type { LogQuerySource } from '@/src/logging/log-query';
import type { LogEntry } from '@/src/schemas/log-entry';

/** 操作トレース（UI-012）の1行 */
export type TraceTimelineRow = {
	readonly entry: LogEntry;
	/** Span の親子関係による階層。ルートの Span と Span を持たないログは 0 */
	readonly depth: number;
	/** Trace 内で最も古いログからの経過時間（ミリ秒） */
	readonly offsetMs: number;
};

/** 発生日時の古い順（同時刻は id 順）に並べる比較関数 */
const oldestFirst = (a: LogEntry, b: LogEntry): number => {
	if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? -1 : 1;
	if (a.id === b.id) return 0;
	return a.id < b.id ? -1 : 1;
};

/** Span 内のログ、または子 Span */
type TraceItem =
	| { readonly kind: 'entry'; readonly entry: LogEntry }
	| { readonly kind: 'span'; readonly spanId: string };

/**
 * 同じ Trace ID のログを、Span の親子関係つきの時系列に並べる（要件 FR-039、UI-012）。副作用なし。
 *
 * - 同じ Span ID のログ（開始・終了など）は1つの Span にまとめ、その Span のログは同じ階層に置く
 * - 子 Span は親 Span より1段深くし、親 Span の中で開始の早い順に並べる
 * - 親 Span が Trace 内に見つからない Span と、Span ID のないログはルート（階層 0）として扱う
 * - 親子関係が循環している場合は、循環内で最も早く始まった Span をルートとして扱う
 */
export const buildTraceTimeline = (entries: readonly LogEntry[]): TraceTimelineRow[] => {
	const sorted = [...entries].sort(oldestFirst);
	const first = sorted[0];
	if (first === undefined) return [];
	const startedAt = Date.parse(first.timestamp);

	// Span ごとの親。最初に親を記録したログの parentSpanId を使い、Trace 内に無い親・自分自身は無視する
	const spanIds = new Set(sorted.flatMap((entry) => (entry.spanId === null ? [] : [entry.spanId])));
	const parentOf = new Map<string, string | null>();
	for (const entry of sorted) {
		if (entry.spanId === null || parentOf.get(entry.spanId)) continue;
		const parent = entry.parentSpanId;
		parentOf.set(
			entry.spanId,
			parent !== null && parent !== entry.spanId && spanIds.has(parent) ? parent : null,
		);
	}
	// 循環している親子関係は、循環内で最も早く始まった Span をルートにして断ち切る
	for (const spanId of spanIds) {
		const seen = new Set([spanId]);
		for (let parent = parentOf.get(spanId) ?? null; parent !== null;) {
			if (parent === spanId) {
				parentOf.set(spanId, null);
				break;
			}
			if (seen.has(parent)) break;
			seen.add(parent);
			parent = parentOf.get(parent) ?? null;
		}
	}

	// 親（null はルート）ごとの子要素。古い順に追加するので、各リストは時系列順になる
	const children = new Map<string | null, TraceItem[]>();
	const addItem = (parent: string | null, item: TraceItem) => {
		const list = children.get(parent);
		if (list === undefined) children.set(parent, [item]);
		else list.push(item);
	};
	const addedSpans = new Set<string>();
	for (const entry of sorted) {
		if (entry.spanId === null) {
			addItem(null, { kind: 'entry', entry });
			continue;
		}
		if (!addedSpans.has(entry.spanId)) {
			addedSpans.add(entry.spanId);
			addItem(parentOf.get(entry.spanId) ?? null, { kind: 'span', spanId: entry.spanId });
		}
		addItem(entry.spanId, { kind: 'entry', entry });
	}

	// Span 自身のログはその階層に、子 Span は1段深く並べる
	const rows: TraceTimelineRow[] = [];
	const emit = (parent: string | null, depth: number) => {
		for (const item of children.get(parent) ?? []) {
			if (item.kind === 'entry') {
				rows.push({
					entry: item.entry,
					depth,
					offsetMs: Date.parse(item.entry.timestamp) - startedAt,
				});
			} else {
				emit(item.spanId, parent === null ? depth : depth + 1);
			}
		}
	};
	emit(null, 0);
	return rows;
};

/** 同一 Trace のログ取得結果 */
export type TraceEntries = {
	readonly entries: readonly LogEntry[];
	/** 上限に達したため、一部のログを取得していない */
	readonly truncated: boolean;
};

type CollectTraceOptions = {
	/** 1回の取得件数 */
	readonly pageSize?: number;
	/** 取得する最大件数。1つの Trace のログが異常に多い場合にメモリへ展開しすぎないための上限。新しいログから数える */
	readonly maxEntries?: number;
};

const DEFAULT_TRACE_PAGE_SIZE = 100;
const DEFAULT_TRACE_MAX_ENTRIES = 1000;

/**
 * 同じ Trace ID のログをページ単位で取得する。ログ一覧と同じ LogQuerySource を使い、取得元を差し替えられる。
 * 取得に失敗した場合は reject する。
 */
export const collectTraceEntries = async (
	source: LogQuerySource,
	traceId: string,
	{
		pageSize = DEFAULT_TRACE_PAGE_SIZE,
		maxEntries = DEFAULT_TRACE_MAX_ENTRIES,
	}: CollectTraceOptions = {},
): Promise<TraceEntries> => {
	const entries: LogEntry[] = [];
	for (;;) {
		const limit = Math.min(pageSize, maxEntries - entries.length);
		const page = await source.search({ filter: { traceId }, offset: entries.length, limit });
		entries.push(...page.entries);
		if (!page.hasMore || page.entries.length === 0) return { entries, truncated: false };
		if (entries.length >= maxEntries) return { entries, truncated: true };
	}
};
