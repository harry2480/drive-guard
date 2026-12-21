import type { ErrorCode } from '@/src/errors/error-codes';
import type {
	IdentificationStatus,
	OperationStatus,
	OperationType,
	ResultType,
} from '@/src/schemas/enums';
import type { ExtensionState } from '@/src/schemas/local-settings';

/**
 * ダッシュボード（UI-003、要件 13.2）に表示する値。
 *
 * 項目ごとに取得元が異なるため、取得できなかった項目だけを「取得できません」と表示し、
 * 他の項目の表示は続ける。取得できなかった項目を正常値（0 件など）として扱わない。
 */
export type DashboardSection<T> =
	| { readonly status: 'ready'; readonly value: T }
	| { readonly status: 'unavailable'; readonly errorCode: ErrorCode };

/** 上限付きの件数。上限に達した場合は capped を true にし、「上限+」と表示する */
export type CappedCount = {
	readonly count: number;
	readonly capped: boolean;
};

export type DashboardAccount = {
	readonly id: string;
	readonly email: string;
	readonly displayName: string | null;
	readonly identificationStatus: IdentificationStatus;
};

export type DashboardOperation = {
	readonly id: string;
	readonly operation: OperationType;
	readonly status: OperationStatus;
	readonly result: ResultType | null;
	readonly startedAt: string;
};

/** 未解消の異常。発生元とエラーコード（分かる場合）を持つ */
export type DashboardIssue = {
	readonly source: string;
	readonly errorCode: string | null;
};

export type LogStorageUsage = {
	readonly entryCount: number;
	readonly bytes: number;
	readonly maxCount: number;
	readonly maxBytes: number;
};

export type DashboardSnapshot = {
	readonly extensionState: DashboardSection<ExtensionState>;
	readonly protectedResourceCount: DashboardSection<number>;
	readonly accounts: DashboardSection<readonly DashboardAccount[]>;
	readonly recentOperations: DashboardSection<readonly DashboardOperation[]>;
	readonly recentBlockedCount: DashboardSection<CappedCount>;
	readonly recentAuthFailureCount: DashboardSection<CappedCount>;
	readonly unresolvedIssues: DashboardSection<readonly DashboardIssue[]>;
	readonly logStorage: DashboardSection<LogStorageUsage>;
	/** 最終診断日時。診断を一度も実行していない場合は null */
	readonly lastDiagnosticAt: DashboardSection<string | null>;
	readonly extensionVersion: string;
	/** 「最近」として集計した期間（日数） */
	readonly recentPeriodDays: number;
};

/**
 * ダッシュボードのデータ取得元。本番はストレージ・IndexedDB から集計し、テストではフェイクに差し替える。
 * 項目ごとの取得失敗は DashboardSection の unavailable で返し、reject しない。
 */
export type DashboardDataSource = {
	load(): Promise<DashboardSnapshot>;
};
