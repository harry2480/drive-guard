import { matchesLogFilter } from '@/src/logging/log-filter';
import type { LogPage, LogPageRequest, LogQuerySource } from '@/src/logging/log-query';
import type { LogEntry } from '@/src/schemas/log-entry';

/** メモリ上のログを新しい順に返すフェイクの取得元。受け取った条件を requests に記録する */
export class FakeLogQuerySource implements LogQuerySource {
	readonly requests: LogPageRequest[] = [];
	entries: LogEntry[];
	failure: unknown = null;

	constructor(entries: LogEntry[] = []) {
		this.entries = entries;
	}

	async search(request: LogPageRequest): Promise<LogPage> {
		this.requests.push(request);
		if (this.failure !== null) throw this.failure;
		const matched = this.entries
			.filter((entry) => matchesLogFilter(entry, request.filter))
			.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
		return {
			entries: matched.slice(request.offset, request.offset + request.limit),
			hasMore: matched.length > request.offset + request.limit,
		};
	}

	get lastRequest(): LogPageRequest | undefined {
		return this.requests.at(-1);
	}
}
