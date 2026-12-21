import type {
	DashboardDataSource,
	DashboardSection,
	DashboardSnapshot,
} from '@/src/dashboard/dashboard-snapshot';
import {
	deriveUnresolvedIssues,
	recentPeriodStart,
	toCappedCount,
} from '@/src/dashboard/dashboard-summary';
import { normalizeError } from '@/src/errors/normalize-error';
import { EXTENSION_STATE_EVENTS } from '@/src/extension-state/extension-state-manager';
import type { LogSearchFilter } from '@/src/logging/log-filter';
import type { LogQuerySource } from '@/src/logging/log-query';
import type { LogRotationLimits } from '@/src/logging/log-rotation-policy';
import type { LogStorageStats } from '@/src/logging/log-storage-probe';
import type { Logger } from '@/src/logging/logger';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { ExtensionState } from '@/src/schemas/local-settings';
import type { OperationRecord } from '@/src/schemas/operation-record';

/** ダッシュボードの取得失敗を記録するログイベント名 */
export const DASHBOARD_EVENTS = {
	sectionLoadFailed: 'dashboard.section_load_failed',
} as const;

/** 状態変更ログを記録するモジュール名（start-extension-state の Logger と一致させる） */
const EXTENSION_STATE_MODULE = 'extension-state';

/** ダッシュボードの各項目の取得元。本番はストレージ・IndexedDB、テストではフェイクを渡す */
export type DashboardDataPorts = {
	loadExtensionState(): Promise<ExtensionState>;
	countProtectedResources(): Promise<number>;
	listAccounts(): Promise<readonly GoogleAccount[]>;
	listOperationRecords(): Promise<readonly OperationRecord[]>;
	/** 最終診断日時。診断を実行していなければ null */
	loadLastDiagnosticAt(): Promise<string | null>;
	readonly logQuery: LogQuerySource;
	readonly logStats: LogStorageStats;
};

export type DashboardDataSourceOptions = {
	readonly ports: DashboardDataPorts;
	/** 取得失敗を記録する共通 Logger */
	readonly logger: Pick<Logger, 'log'>;
	readonly now: () => number;
	readonly extensionVersion: string;
	readonly logLimits: Pick<LogRotationLimits, 'maxCount' | 'maxBytes'>;
	/** 「最近」として集計する日数。既定は 7 日 */
	readonly recentPeriodDays?: number;
	/** 最近の操作の表示件数。既定は 5 件 */
	readonly recentOperationLimit?: number;
	/** 件数集計の上限。既定は 1,000 件（大量ログを一括で読み込まない、NFR-002） */
	readonly countCap?: number;
};

type SectionName = Exclude<keyof DashboardSnapshot, 'extensionVersion' | 'recentPeriodDays'>;

/**
 * ダッシュボード（UI-003）のデータ取得元を作る。
 *
 * 項目ごとに独立して取得し、失敗した項目は共通 Logger に記録して unavailable として返す（他の項目は表示を続ける）。
 */
export const createDashboardDataSource = ({
	ports,
	logger,
	now,
	extensionVersion,
	logLimits,
	recentPeriodDays = 7,
	recentOperationLimit = 5,
	countCap = 1000,
}: DashboardDataSourceOptions): DashboardDataSource => {
	const section = async <T>(
		name: SectionName,
		task: () => Promise<T>,
	): Promise<DashboardSection<T>> => {
		try {
			return { status: 'ready', value: await task() };
		} catch (error) {
			const { code } = normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' });
			try {
				await logger.log({
					level: 'WARN',
					category: 'SYSTEM',
					event: DASHBOARD_EVENTS.sectionLoadFailed,
					message: 'ダッシュボードの項目を取得できませんでした',
					result: 'FAILURE',
					error,
					errorCode: code,
					context: { section: name },
				});
			} catch (logError) {
				// ログの保存先自体が読み書きできない場合があるため、記録の失敗はコンソールに残す
				console.error('[LOG_PERSIST_FAILED] ダッシュボードの取得失敗を記録できませんでした', {
					section: name,
					error,
					logError,
				});
			}
			return { status: 'unavailable', errorCode: code };
		}
	};

	const countRecent = async (filter: LogSearchFilter) => {
		const page = await ports.logQuery.search({ filter, offset: 0, limit: countCap });
		return toCappedCount(page.entries.length, page.hasMore, countCap);
	};

	const load = async (): Promise<DashboardSnapshot> => {
		const from = recentPeriodStart(now(), recentPeriodDays);
		const extensionStatePromise = section('extensionState', () => ports.loadExtensionState());
		const [
			extensionState,
			protectedResourceCount,
			accounts,
			recentOperations,
			recentBlockedCount,
			recentAuthFailureCount,
			logStorage,
			lastDiagnosticAt,
		] = await Promise.all([
			extensionStatePromise,
			section('protectedResourceCount', () => ports.countProtectedResources()),
			section('accounts', async () =>
				(await ports.listAccounts()).map(({ id, email, displayName, identificationStatus }) => ({
					id,
					email,
					displayName,
					identificationStatus,
				})),
			),
			section('recentOperations', async () =>
				[...(await ports.listOperationRecords())]
					.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
					.slice(0, recentOperationLimit)
					.map(({ id, operation, status, result, startedAt }) => ({
						id,
						operation,
						status,
						result,
						startedAt,
					})),
			),
			section('recentBlockedCount', () => countRecent({ from, result: 'BLOCKED' })),
			section('recentAuthFailureCount', () =>
				countRecent({ from, category: 'AUTH', result: 'FAILURE' }),
			),
			section('logStorage', async () => {
				const [entryCount, bytes] = await Promise.all([
					ports.logStats.count(),
					ports.logStats.getLogicalSize(),
				]);
				return { entryCount, bytes, maxCount: logLimits.maxCount, maxBytes: logLimits.maxBytes };
			}),
			section('lastDiagnosticAt', () => ports.loadLastDiagnosticAt()),
		]);

		// 状態を取得できなければ未解消の異常も判定できない（異常がないようには見せない）
		const unresolvedIssues: DashboardSnapshot['unresolvedIssues'] =
			extensionState.status !== 'ready'
				? extensionState
				: await section('unresolvedIssues', async () => {
						const page = await ports.logQuery.search({
							filter: { module: EXTENSION_STATE_MODULE, keyword: EXTENSION_STATE_EVENTS.changed },
							offset: 0,
							limit: 1,
						});
						return deriveUnresolvedIssues(extensionState.value, page.entries[0]);
					});

		return {
			extensionState,
			protectedResourceCount,
			accounts,
			recentOperations,
			recentBlockedCount,
			recentAuthFailureCount,
			unresolvedIssues,
			logStorage,
			lastDiagnosticAt,
			extensionVersion,
			recentPeriodDays,
		};
	};

	return { load };
};
