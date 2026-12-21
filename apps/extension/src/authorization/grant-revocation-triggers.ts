import { z } from 'zod';
import type { AccountManager } from '@/src/accounts/account-manager';
import type {
	AuthorizationManager,
	GrantRevocationReason,
	GrantRevocationScope,
} from '@/src/authorization/authorization-manager';
import { ProtectionRevisionSchema } from '@/src/schemas/local-settings';

/**
 * 認証許可の失効トリガーの配線（要件 FR-015、AC-028〜030・036、TG-009）。
 *
 * 状況の変化を検知したら、該当する未消費の許可を Authorization Manager で失効させる。
 * - 対象タブの終了: `tabs.onRemoved`
 * - ページ遷移・再読み込み・タブの破棄: `tabs.onUpdated`（`status: 'loading'`・`url`・`discarded`）
 * - タブの置き換え: `tabs.onReplaced`
 * - アカウントの変更: Account Manager の `onAccountSwitched`
 * - 保護設定の変更: `storage.onChanged` の `protectionRevision`
 *
 * いずれも `tabs` 権限なしで受け取れるイベント・項目だけを使う（要件 14.2）。
 * `url` は host_permissions の対象（drive.google.com）のタブでのみ渡されるため、
 * Drive 外への遷移は `status: 'loading'` で検知する。
 *
 * Service Worker・ブラウザの再起動では、許可がメモリ上にしかないため自動的に失われ、復元されない。
 * 期限切れ・対象や操作種別・ドキュメントの変更・検証失敗は消費時に Authorization Manager が失効させる。
 *
 * chrome のイベントリスナーは Service Worker の起動直後に同期的に登録する必要があるため、
 * この関数は同期的にすべてのリスナーを登録する。
 */

/** chrome のイベント（`chrome.events.Event`）の最小限の形。単体テストではフェイクに差し替える */
export type ExtensionEvent<Listener> = {
	addListener(listener: Listener): void;
	removeListener(listener: Listener): void;
};

export type TabEvents = {
	readonly onRemoved: ExtensionEvent<(tabId: number, removeInfo: unknown) => void>;
	readonly onUpdated: ExtensionEvent<(tabId: number, changeInfo: unknown, tab: unknown) => void>;
	readonly onReplaced: ExtensionEvent<(addedTabId: number, removedTabId: number) => void>;
};

export type StorageEvents = {
	readonly onChanged: ExtensionEvent<(changes: unknown, areaName: string) => void>;
};

export type GrantRevocationTriggerDependencies = {
	readonly authorizationManager: Pick<AuthorizationManager, 'revoke'>;
	readonly accountManager: Pick<AccountManager, 'onAccountSwitched'>;
	/** 本番では `browser.tabs` */
	readonly tabs: TabEvents;
	/** 本番では `browser.storage` */
	readonly storage: StorageEvents;
	/** 失効処理が想定外に失敗した場合の通知先 */
	readonly onError: (error: unknown) => void;
};

const TabIdSchema = z.int().nonnegative();

/** ページ遷移とみなす `tabs.onUpdated` の変更内容。それ以外の項目は無視する */
const TabChangeSchema = z.looseObject({
	status: z.string().optional(),
	url: z.string().optional(),
	discarded: z.boolean().optional(),
});

/** protectionRevision の変更内容 */
const StorageChangesSchema = z.record(z.string(), z.unknown());
const RevisionChangeSchema = z.looseObject({ newValue: z.unknown().optional() });

const PROTECTION_REVISION_KEY = 'protectionRevision';

/** `tabs.onUpdated` の変更内容がページ遷移・再読み込み・破棄にあたるかを判定する */
export const isNavigationChange = (changeInfo: unknown): boolean => {
	const parsed = TabChangeSchema.safeParse(changeInfo);
	if (!parsed.success) {
		// 判定できない変更は遷移とみなす（Fail Closed）
		return true;
	}
	const { status, url, discarded } = parsed.data;
	return status === 'loading' || url !== undefined || discarded === true;
};

/**
 * `storage.onChanged` の内容から、失効に使う保護設定リビジョンを取り出す。
 * - 保護設定が変わっていなければ null
 * - 新しいリビジョンが読めない（削除・不正値）場合は 'unknown'
 */
export const extractProtectionRevisionChange = (
	changes: unknown,
	areaName: string,
): number | 'unknown' | null => {
	if (areaName !== 'local') {
		return null;
	}
	const parsedChanges = StorageChangesSchema.safeParse(changes);
	if (!parsedChanges.success) {
		return 'unknown';
	}
	if (!(PROTECTION_REVISION_KEY in parsedChanges.data)) {
		return null;
	}
	const change = RevisionChangeSchema.safeParse(parsedChanges.data[PROTECTION_REVISION_KEY]);
	if (!change.success) {
		return 'unknown';
	}
	const revision = ProtectionRevisionSchema.safeParse(change.data.newValue);
	return revision.success ? revision.data : 'unknown';
};

/** 失効トリガーを登録し、登録を解除する関数を返す */
export const startGrantRevocationTriggers = (
	deps: GrantRevocationTriggerDependencies,
): (() => void) => {
	const { authorizationManager, accountManager, tabs, storage, onError } = deps;

	const revoke = (scope: GrantRevocationScope, reason: GrantRevocationReason): void => {
		// 失効自体は revoke の呼び出し時点で同期的に確定する。ログ記録の失敗は通知する
		authorizationManager.revoke(scope, reason).catch(onError);
	};

	/** タブ ID を検証してから失効させる。不正なタブ ID では対象を特定できないため全件失効させる */
	const revokeTab = (tabIdInput: unknown, reason: GrantRevocationReason): void => {
		const tabId = TabIdSchema.safeParse(tabIdInput);
		revoke(tabId.success ? { kind: 'tab', tabId: tabId.data } : { kind: 'all' }, reason);
	};

	const handleRemoved = (tabId: number): void => {
		revokeTab(tabId, 'TAB_CLOSED');
	};

	const handleUpdated = (tabId: number, changeInfo: unknown): void => {
		if (isNavigationChange(changeInfo)) {
			revokeTab(tabId, 'PAGE_NAVIGATED');
		}
	};

	const handleReplaced = (_addedTabId: number, removedTabId: number): void => {
		revokeTab(removedTabId, 'TAB_REPLACED');
	};

	const handleStorageChanged = (changes: unknown, areaName: string): void => {
		const revision = extractProtectionRevisionChange(changes, areaName);
		if (revision === null) {
			return;
		}
		revoke(
			revision === 'unknown' ? { kind: 'all' } : { kind: 'policy_revision_other_than', revision },
			'PROTECTION_SETTINGS_CHANGED',
		);
	};

	tabs.onRemoved.addListener(handleRemoved);
	tabs.onUpdated.addListener(handleUpdated);
	tabs.onReplaced.addListener(handleReplaced);
	storage.onChanged.addListener(handleStorageChanged);
	const unsubscribeAccount = accountManager.onAccountSwitched((event) => {
		revokeTab(event.tabId, 'ACCOUNT_SWITCHED');
	});

	return () => {
		tabs.onRemoved.removeListener(handleRemoved);
		tabs.onUpdated.removeListener(handleUpdated);
		tabs.onReplaced.removeListener(handleReplaced);
		storage.onChanged.removeListener(handleStorageChanged);
		unsubscribeAccount();
	};
};
