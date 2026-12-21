import type {
	CappedCount,
	DashboardIssue,
	DashboardSection,
	LogStorageUsage,
} from '@/src/dashboard/dashboard-snapshot';
import { EXTENSION_STATE_EVENTS } from '@/src/extension-state/extension-state-manager';
import { isNearCapacity } from '@/src/logging/log-rotation-policy';
import type { LogEntry } from '@/src/schemas/log-entry';
import type { ExtensionState } from '@/src/schemas/local-settings';
import { z } from 'zod';

/**
 * ダッシュボードの集計・判定を行う純粋関数（ストレージ・時刻に直接依存しない）。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** 「最近」の集計期間の開始日時（UTC の ISO 8601） */
export const recentPeriodStart = (now: number, days: number): string =>
	new Date(now - days * DAY_MS).toISOString();

/** 上限 cap 件まで取得した件数を、上限到達の有無とともに返す */
export const toCappedCount = (fetched: number, hasMore: boolean, cap: number): CappedCount => ({
	count: Math.min(fetched, cap),
	capped: hasMore || fetched > cap,
});

/** 状態変更ログ（extension_state.changed）のうち、ダッシュボードで使うコンテキスト */
const StateChangeContextSchema = z.object({
	state: z.string(),
	issueSources: z.array(z.string()),
	issueSource: z.string().optional(),
	issueErrorCode: z.string().optional(),
});

const ABNORMAL_STATES: readonly ExtensionState[] = ['DEGRADED', 'ERROR'];

/**
 * 未解消の異常を求める。
 *
 * 異常の一覧は Service Worker のメモリ上にあるため、最新の状態変更ログに残った発生元の一覧から復元する。
 * 現在の状態が DEGRADED・ERROR でなければ未解消の異常はない。異常状態なのに発生元を特定できない場合は、
 * 「発生元不明」の異常を1件返し、異常がないようには見せない。
 */
export const deriveUnresolvedIssues = (
	state: ExtensionState,
	latestStateChange: LogEntry | undefined,
): DashboardIssue[] => {
	if (!ABNORMAL_STATES.includes(state)) {
		return [];
	}
	const unknownIssue: DashboardIssue = { source: 'UNKNOWN', errorCode: null };
	if (
		latestStateChange === undefined ||
		latestStateChange.event !== EXTENSION_STATE_EVENTS.changed
	) {
		return [unknownIssue];
	}
	const parsed = StateChangeContextSchema.safeParse(latestStateChange.context);
	if (!parsed.success || parsed.data.issueSources.length === 0) {
		return [unknownIssue];
	}
	const { issueSources, issueSource, issueErrorCode } = parsed.data;
	return issueSources.map((source) => ({
		source,
		errorCode: source === issueSource ? (issueErrorCode ?? null) : null,
	}));
};

/** ログ保存状態 */
export type LogStorageStatus = 'OK' | 'NEAR_CAPACITY' | 'FAILING' | 'UNKNOWN';

/**
 * ログ保存状態を判定する。ログ保存の異常（LOG_PERSISTENCE）が未解消なら FAILING、
 * 使用量か異常の一覧を取得できなければ UNKNOWN とし、確認できないものを OK として表示しない。
 */
export const deriveLogStorageStatus = (
	usage: DashboardSection<LogStorageUsage>,
	issues: DashboardSection<readonly DashboardIssue[]>,
): LogStorageStatus => {
	if (
		issues.status === 'ready' &&
		issues.value.some((issue) => issue.source === 'LOG_PERSISTENCE')
	) {
		return 'FAILING';
	}
	if (usage.status !== 'ready' || issues.status !== 'ready') {
		return 'UNKNOWN';
	}
	const { entryCount, bytes, maxCount, maxBytes } = usage.value;
	return isNearCapacity({ count: entryCount, bytes }, { maxCount, maxBytes, retentionMs: 0 })
		? 'NEAR_CAPACITY'
		: 'OK';
};
