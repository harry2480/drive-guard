import type { ErrorCode } from '@/src/errors/error-codes';
import type { ExtensionState, SetupStatus } from '@/src/schemas/local-settings';

/**
 * 拡張機能の状態（要件 13.3）を入力から決める純粋関数。
 *
 * 優先順位（上ほど優先）:
 * 1. ERROR の異常が1件でもある → ERROR
 * 2. DEGRADED の異常が1件でもある → DEGRADED
 * 3. 初期化が終わっていない、または初期セットアップ状態を読み込めていない → INITIALIZING
 * 4. 初期セットアップが完了していない → SETUP_REQUIRED
 * 5. それ以外 → ACTIVE
 *
 * 異常は原因が解消される（issues から取り除かれる）まで状態に反映し続ける（要件 FR-043）。
 * 初期セットアップが COMPLETED でない限り ACTIVE を返さない（要件 FR-001、AC-082）。
 */

/** 異常の発生元。発生元ごとに1件だけ保持し、同一原因の重複を状態変化として扱わない */
export const EXTENSION_ISSUE_SOURCES = [
	/** ログの永続化（#28 の ResilientLogSink） */
	'LOG_PERSISTENCE',
	/** 設定ストア（chrome.storage.local）の初期化・読み込み */
	'SETTINGS_STORAGE',
	/**
	 * ERROR・FATAL のログによる通知（#62、要件 FR-043）。バッジで知らせるため ERROR として扱い、
	 * 通知の表示期間が過ぎると解消する
	 */
	'ERROR_NOTIFICATION',
] as const;
export type ExtensionIssueSource = (typeof EXTENSION_ISSUE_SOURCES)[number];

/** 異常の重大度。拡張機能の状態 DEGRADED・ERROR に対応する */
export type ExtensionIssueSeverity = Extract<ExtensionState, 'DEGRADED' | 'ERROR'>;

export type ExtensionIssue = {
	readonly source: ExtensionIssueSource;
	readonly severity: ExtensionIssueSeverity;
	readonly errorCode: ErrorCode;
	/** 診断用の補足（理由コードなど）。利用者の入力値や秘密情報を含めない */
	readonly reason: string | null;
};

export type ExtensionStateInput = {
	/** 起動時の初期化処理が終わったか */
	readonly initialized: boolean;
	/** 初期セットアップの進行状態。読み込めていない場合は null */
	readonly setupStatus: SetupStatus | null;
	readonly issues: readonly Pick<ExtensionIssue, 'severity'>[];
};

export const deriveExtensionState = (input: ExtensionStateInput): ExtensionState => {
	if (input.issues.some((issue) => issue.severity === 'ERROR')) {
		return 'ERROR';
	}
	if (input.issues.some((issue) => issue.severity === 'DEGRADED')) {
		return 'DEGRADED';
	}
	if (!input.initialized || input.setupStatus === null) {
		return 'INITIALIZING';
	}
	if (input.setupStatus !== 'COMPLETED') {
		return 'SETUP_REQUIRED';
	}
	return 'ACTIVE';
};
