import type { LogSearchFilter } from '@/src/logging/log-filter';
import type { LogEntry } from '@/src/schemas/log-entry';

/** ログ一覧の1ページ分の取得条件。offset は先頭から読み飛ばす件数 */
export type LogPageRequest = {
	readonly filter: LogSearchFilter;
	readonly offset: number;
	readonly limit: number;
};

/** ログ一覧の1ページ分。発生日時の新しい順に並ぶ */
export type LogPage = {
	readonly entries: readonly LogEntry[];
	/** 次のページがあるか */
	readonly hasMore: boolean;
};

/**
 * ログ一覧画面（UI-010）のデータ取得元。IndexedDB 実装と、テスト用のフェイクに差し替える。
 * 読み取り専用で、ログの記録には関与しない（AC-069）。取得に失敗した場合は reject する。
 */
export type LogQuerySource = {
	search(request: LogPageRequest): Promise<LogPage>;
};
