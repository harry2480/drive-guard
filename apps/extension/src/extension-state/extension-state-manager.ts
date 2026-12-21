import { normalizeError } from '@/src/errors/normalize-error';
import {
	deriveExtensionState,
	type ExtensionIssue,
	type ExtensionIssueSource,
} from '@/src/extension-state/derive-extension-state';
import { applyExtensionBadge, type BadgeAction } from '@/src/extension-state/extension-badge';
import type { LogInput, Logger } from '@/src/logging/logger';
import type { LogPersistenceEvent } from '@/src/logging/resilient-log-sink';
import type { TraceContext } from '@/src/logging/trace-context';
import type { LogLevel } from '@/src/schemas/enums';
import type { ExtensionState, SetupStatus } from '@/src/schemas/local-settings';
import type { SettingsStore } from '@/src/storage/settings-store';

/**
 * 拡張機能の状態管理（要件 13.3・13.4、FR-001、FR-043）。
 *
 * 初期化の進行、初期セットアップ状態、発生元ごとの異常から状態を決め、変化したときに
 * バッジ表示・chrome.storage.local への保存・ログ記録を行う。
 * 状態の更新は1本のキューで直列に処理し、並行した更新で表示が逆転しないようにする。
 *
 * 異常（DEGRADED・ERROR）は発生元が解消を通知するまで維持する。Service Worker の再起動後は
 * メモリ上の異常を引き継がず、発生元（ログ保存など）が再び検知した時点で反映する。
 *
 * ログの記録自体が失敗した場合（ログ保存の異常時など）は、記録しようとしたログは
 * ResilientLogSink の緊急ログバッファに保持され、失敗は LOG_PERSISTENCE の異常として状態に反映される。
 * ここで再度 Logger を呼ぶと再帰しうるため、失敗回数を `logFailureCount` として公開する（AC-068）。
 */

/** 状態管理のログイベント名 */
export const EXTENSION_STATE_EVENTS = {
	changed: 'extension_state.changed',
	initializeFailed: 'extension_state.initialize_failed',
	badgeFailed: 'extension_state.badge_failed',
	persistFailed: 'extension_state.persist_failed',
	setupStatusFailed: 'extension_state.setup_status_failed',
} as const;

/** 状態を再計算したきっかけ。状態変更ログのコンテキストに残す */
export type ExtensionStateChangeCause =
	'INITIALIZE' | 'ISSUE_REPORTED' | 'ISSUE_RESOLVED' | 'SETUP_STATUS_CHANGED';

export type ExtensionStateSnapshot = {
	readonly state: ExtensionState;
	readonly initialized: boolean;
	readonly setupStatus: SetupStatus | null;
	readonly issues: readonly ExtensionIssue[];
	/** 状態管理のログ記録に失敗した累計回数 */
	readonly logFailureCount: number;
};

export type ExtensionStateManager = {
	/** 現在の状態 */
	getState(): ExtensionState;
	getSnapshot(): ExtensionStateSnapshot;
	/**
	 * 起動時の初期化。INITIALIZING を表示してから設定ストアを初期化し、初期セットアップ状態を読み込む。
	 * 初期化・スキーマ移行・読み込みに失敗した場合は ERROR にする（Fail Closed）。reject しない。
	 */
	initialize(trace?: TraceContext | null): Promise<ExtensionState>;
	/** 初期セットアップ状態を保存して状態を再計算する。保存に失敗した場合は状態を変えずに reject する */
	updateSetupStatus(status: SetupStatus, trace?: TraceContext | null): Promise<ExtensionState>;
	/**
	 * 他の実行コンテキスト（初期セットアップ画面）が chrome.storage.local に保存した初期セットアップ状態を
	 * 反映する。保存はしない。値が不正な場合（null）は設定の異常（ERROR）として扱い、ACTIVE にしない。reject しない
	 */
	applyStoredSetupStatus(
		status: SetupStatus | null,
		trace?: TraceContext | null,
	): Promise<ExtensionState>;
	/** 異常を登録する。同じ発生元の異常は置き換える。reject しない */
	reportIssue(issue: ExtensionIssue, trace?: TraceContext | null): Promise<ExtensionState>;
	/** 発生元の異常が解消したことを登録する。reject しない */
	resolveIssue(source: ExtensionIssueSource, trace?: TraceContext | null): Promise<ExtensionState>;
	/** ResilientLogSink の onEvent に渡す受信側。同期的に受け取り、状態の更新はキューで行う */
	handleLogPersistenceEvent(event: LogPersistenceEvent): void;
	/** キューに積まれた更新がすべて終わるまで待つ */
	whenIdle(): Promise<void>;
};

export type ExtensionStateManagerDependencies = {
	readonly settingsStore: SettingsStore;
	readonly badge: BadgeAction;
	readonly logger: Logger;
	/**
	 * 異常の一覧が変わったときに呼ぶ受信側（通知管理、#62）。状態が変わらない場合も呼ぶ。
	 * 例外を投げてはならない
	 */
	readonly onIssuesChanged?: (issues: readonly ExtensionIssue[]) => void;
};

/** 状態に応じたログレベル（要件 FR-043: ERROR はバッジで通知する異常） */
const levelFor = (state: ExtensionState): LogLevel => {
	if (state === 'ERROR') return 'ERROR';
	if (state === 'DEGRADED') return 'WARN';
	return 'INFO';
};

export const createExtensionStateManager = (
	deps: ExtensionStateManagerDependencies,
): ExtensionStateManager => {
	const { settingsStore, badge, logger, onIssuesChanged } = deps;

	let state: ExtensionState = 'INITIALIZING';
	let initialized = false;
	let setupStatus: SetupStatus | null = null;
	const issues = new Map<ExtensionIssueSource, ExtensionIssue>();
	let logFailureCount = 0;
	let queue: Promise<unknown> = Promise.resolve();

	/** キューの末尾に処理を積む。前の処理の失敗は後続に影響させない */
	const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
		const run = queue.then(task, task);
		queue = run.catch(() => undefined);
		return run;
	};

	const safeLog = async (input: LogInput): Promise<void> => {
		try {
			await logger.log(input);
		} catch {
			// ログは緊急ログバッファに保持され、保存失敗は状態に反映される。再帰を避けるため回数だけ残す
			logFailureCount += 1;
		}
	};

	const issueSources = () => [...issues.keys()];

	const notifyIssuesChanged = () => {
		onIssuesChanged?.([...issues.values()]);
	};

	/** 状態を表示・保存する。失敗はログに記録し、メモリ上の状態は維持する */
	const publish = async (next: ExtensionState, trace: TraceContext | null | undefined) => {
		try {
			await applyExtensionBadge(badge, next);
		} catch (error) {
			await safeLog({
				level: 'WARN',
				category: 'SYSTEM',
				event: EXTENSION_STATE_EVENTS.badgeFailed,
				message: '拡張機能バッジの更新に失敗しました',
				result: 'FAILURE',
				error,
				errorCode: 'UNKNOWN_ERROR',
				context: { state: next },
				trace,
			});
		}
		try {
			await settingsStore.saveExtensionState(next, trace);
		} catch (error) {
			await safeLog({
				level: 'WARN',
				category: 'SYSTEM',
				event: EXTENSION_STATE_EVENTS.persistFailed,
				message: '拡張機能の状態の保存に失敗しました',
				result: 'FAILURE',
				error,
				errorCode: 'STORAGE_WRITE_FAILED',
				context: { state: next },
				trace,
			});
		}
	};

	/** 状態を再計算し、変化した場合だけ表示・保存・記録する（同一原因の連続通知を抑制する） */
	const commit = async (
		cause: ExtensionStateChangeCause,
		trace: TraceContext | null | undefined,
		issue?: ExtensionIssue,
	): Promise<ExtensionState> => {
		const previous = state;
		const next = deriveExtensionState({ initialized, setupStatus, issues: [...issues.values()] });
		if (next === previous) {
			return next;
		}
		state = next;
		await publish(next, trace);
		await safeLog({
			level: levelFor(next),
			category: 'SYSTEM',
			event: EXTENSION_STATE_EVENTS.changed,
			message: `拡張機能の状態を ${previous} から ${next} に変更しました`,
			// 状態の変更自体は成功しているため result は SUCCESS とし、異常のエラーコードはコンテキストに残す
			result: 'SUCCESS',
			context: {
				previousState: previous,
				state: next,
				cause,
				setupStatus,
				issueSources: issueSources(),
				...(issue === undefined
					? {}
					: {
							issueSource: issue.source,
							issueSeverity: issue.severity,
							issueErrorCode: issue.errorCode,
							reason: issue.reason,
						}),
			},
			trace,
		});
		return next;
	};

	const reportIssueNow = (issue: ExtensionIssue, trace: TraceContext | null | undefined) => {
		issues.set(issue.source, issue);
		notifyIssuesChanged();
		return commit('ISSUE_REPORTED', trace, issue);
	};

	const initialize = (trace?: TraceContext | null) =>
		enqueue(async () => {
			// 起動直後は INITIALIZING を表示する（状態は変わらないため commit では表示されない）
			await publish(state, trace);
			try {
				const result = await settingsStore.initialize(trace);
				if (result.status === 'failed') {
					initialized = true;
					return await reportIssueNow(
						{
							source: 'SETTINGS_STORAGE',
							severity: 'ERROR',
							errorCode: 'MIGRATION_FAILED',
							reason: 'MIGRATION_FAILED',
						},
						trace,
					);
				}
				setupStatus = (await settingsStore.load(trace)).setupStatus;
			} catch (error) {
				const normalized = normalizeError(error, { fallbackCode: 'INIT_FAILED' });
				await safeLog({
					level: 'ERROR',
					category: 'SYSTEM',
					event: EXTENSION_STATE_EVENTS.initializeFailed,
					message: '拡張機能の状態の初期化に失敗しました',
					result: 'FAILURE',
					error,
					errorCode: normalized.code,
					trace,
				});
				initialized = true;
				return await reportIssueNow(
					{
						source: 'SETTINGS_STORAGE',
						severity: 'ERROR',
						errorCode: normalized.code,
						reason: 'INITIALIZE_FAILED',
					},
					trace,
				);
			}
			initialized = true;
			return await commit('INITIALIZE', trace);
		});

	const updateSetupStatus = (status: SetupStatus, trace?: TraceContext | null) =>
		enqueue(async () => {
			try {
				await settingsStore.saveSetupStatus(status, trace);
			} catch (error) {
				// 保存できない間は ACTIVE にしない。呼び出し元（セットアップ画面）に失敗を伝える
				await safeLog({
					level: 'ERROR',
					category: 'SYSTEM',
					event: EXTENSION_STATE_EVENTS.setupStatusFailed,
					message: '初期セットアップ状態の保存に失敗しました',
					result: 'FAILURE',
					error,
					errorCode: 'STORAGE_WRITE_FAILED',
					context: { setupStatus: status },
					trace,
				});
				throw error;
			}
			setupStatus = status;
			return await commit('SETUP_STATUS_CHANGED', trace);
		});

	const applyStoredSetupStatus = (status: SetupStatus | null, trace?: TraceContext | null) =>
		enqueue(async () => {
			if (status === null) {
				return await reportIssueNow(
					{
						source: 'SETTINGS_STORAGE',
						severity: 'ERROR',
						errorCode: 'STORAGE_READ_FAILED',
						reason: 'SETUP_STATUS_INVALID',
					},
					trace,
				);
			}
			// 初期化の完了前は、初期化時の読み込みで反映される
			if (!initialized || status === setupStatus) {
				return state;
			}
			setupStatus = status;
			return await commit('SETUP_STATUS_CHANGED', trace);
		});

	const reportIssue = (issue: ExtensionIssue, trace?: TraceContext | null) =>
		enqueue(() => reportIssueNow(issue, trace));

	const resolveIssue = (source: ExtensionIssueSource, trace?: TraceContext | null) =>
		enqueue(async () => {
			if (!issues.delete(source)) {
				return state;
			}
			notifyIssuesChanged();
			return await commit('ISSUE_RESOLVED', trace);
		});

	const handleLogPersistenceEvent = (event: LogPersistenceEvent): void => {
		// reportIssue・resolveIssue は reject しない（失敗はログ・状態として記録済み）
		if (event.type === 'LOG_PERSISTENCE_FAILED') {
			void reportIssue({
				source: 'LOG_PERSISTENCE',
				severity: event.extensionState,
				errorCode: event.errorCode,
				reason: event.reason,
			});
			return;
		}
		void resolveIssue('LOG_PERSISTENCE');
	};

	return {
		getState: () => state,
		getSnapshot: () => ({
			state,
			initialized,
			setupStatus,
			issues: [...issues.values()],
			logFailureCount,
		}),
		initialize,
		updateSetupStatus,
		applyStoredSetupStatus,
		reportIssue,
		resolveIssue,
		handleLogPersistenceEvent,
		whenIdle: async () => {
			await queue;
		},
	};
};
