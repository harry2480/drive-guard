import type { ExtensionIssue } from '@/src/extension-state/derive-extension-state';
import type { BadgeAction } from '@/src/extension-state/extension-badge';
import {
	createExtensionStateManager,
	type ExtensionStateManager,
} from '@/src/extension-state/extension-state-manager';
import type { Logger } from '@/src/logging/logger';
import type { LogPersistenceEvent } from '@/src/logging/resilient-log-sink';
import { type LocalSettings, SetupStatusSchema } from '@/src/schemas/local-settings';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import { createSettingsStore } from '@/src/storage/settings-store';
import { createStorageLog } from '@/src/storage/storage-log';

/**
 * Service Worker 起動時に拡張機能の状態管理を組み立てて初期化する。
 *
 * ログの保存先（ResilientLogSink）と Logger は Service Worker で1つだけ組み立てたものを受け取り、
 * ここでは別のログ DB 接続や LogSink を作らない。
 * 初期化は非同期に進め、完了までバッジに INITIALIZING（...）を表示する。
 */

type LogPersistenceEventTarget = Pick<ExtensionStateManager, 'handleLogPersistenceEvent'>;

/**
 * ResilientLogSink の onEvent と状態管理をつなぐ中継。
 *
 * ResilientLogSink → Logger → 状態管理 の順に生成するため、状態管理の接続前に届いたイベントは
 * 保持しておき、接続時に届いた順に渡す（取りこぼさない）。
 */
export type LogPersistenceEventRelay = {
	readonly onEvent: (event: LogPersistenceEvent) => void;
	connect(target: LogPersistenceEventTarget): void;
};

export const createLogPersistenceEventRelay = (): LogPersistenceEventRelay => {
	let connected: LogPersistenceEventTarget | null = null;
	const pending: LogPersistenceEvent[] = [];
	return {
		onEvent: (event) => {
			if (connected === null) {
				pending.push(event);
				return;
			}
			connected.handleLogPersistenceEvent(event);
		},
		connect: (target) => {
			connected = target;
			for (const event of pending.splice(0)) {
				target.handleLogPersistenceEvent(event);
			}
		},
	};
};

/** chrome.storage.local で初期セットアップ状態を保存しているキー（LocalSettings のキー） */
const SETUP_STATUS_KEY = 'setupStatus' satisfies keyof LocalSettings;

/** `chrome.storage.local.onChanged` のうち購読に使う操作（単体テストではフェイクに差し替える） */
export type LocalStorageChangeEvent = {
	addListener(listener: (changes: Record<string, unknown>) => void): void;
};

type SetupStatusTarget = Pick<ExtensionStateManager, 'applyStoredSetupStatus'>;

/**
 * 初期セットアップ画面（UI-001）が保存した初期セットアップ状態を状態管理に反映する。
 * 値は Zod で検証し、不正・削除された場合は null（設定の異常）として渡す（ACTIVE にしない）。
 */
export const subscribeSetupStatusChanges = (
	event: LocalStorageChangeEvent,
	target: SetupStatusTarget,
): void => {
	event.addListener((changes) => {
		if (!Object.hasOwn(changes, SETUP_STATUS_KEY)) return;
		const change: unknown = changes[SETUP_STATUS_KEY];
		const newValue =
			typeof change === 'object' && change !== null && 'newValue' in change
				? change.newValue
				: undefined;
		const parsed = SetupStatusSchema.safeParse(newValue);
		// applyStoredSetupStatus は reject しない（失敗はログ・状態として記録される）
		void target.applyStoredSetupStatus(parsed.success ? parsed.data : null);
	});
};

export type StartExtensionStateDependencies = {
	readonly action: BadgeAction;
	readonly storage: KeyValueStorage;
	/** Service Worker 共通の LogSink を使うモジュール別 Logger の生成 */
	readonly createLogger: (module: string) => Logger;
	/** ResilientLogSink の onEvent から呼ぶ中継 */
	readonly relay: LogPersistenceEventRelay;
	/** 異常の一覧が変わったときに呼ぶ受信側（通知管理、#62） */
	readonly onIssuesChanged?: (issues: readonly ExtensionIssue[]) => void;
	/** chrome.storage.local の変更通知。初期セットアップ画面が保存した初期セットアップ状態を反映する */
	readonly localStorageChanges?: LocalStorageChangeEvent;
};

export type StartedExtensionState = {
	readonly manager: ExtensionStateManager;
	/** 初期化の完了（reject しない） */
	readonly ready: Promise<unknown>;
};

export const startExtensionState = (
	deps: StartExtensionStateDependencies,
): StartedExtensionState => {
	const settingsStore = createSettingsStore({
		storage: deps.storage,
		storageLog: createStorageLog(deps.createLogger('storage')),
	});
	const manager = createExtensionStateManager({
		settingsStore,
		badge: deps.action,
		logger: deps.createLogger('extension-state'),
		...(deps.onIssuesChanged === undefined ? {} : { onIssuesChanged: deps.onIssuesChanged }),
	});
	// 初期化（INITIALIZING の表示と設定の読み込み）を先にキューへ積み、その後に異常を反映する
	const ready = manager.initialize();
	deps.relay.connect(manager);
	if (deps.localStorageChanges !== undefined) {
		subscribeSetupStatusChanges(deps.localStorageChanges, manager);
	}
	return { manager, ready };
};
