import type { AccountSwitchListener } from '@/src/accounts/account-manager';
import {
	type AuthorizationManager,
	createAuthorizationManager,
} from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import {
	type ExtensionEvent,
	extractProtectionRevisionChange,
	isNavigationChange,
	type StorageEvents,
	startGrantRevocationTriggers,
	type TabEvents,
} from '@/src/authorization/grant-revocation-triggers';
import { createLogger } from '@/src/logging/logger';
import type { LogSink } from '@/src/logging/log-sink';
import type { LogEntry } from '@/src/schemas/log-entry';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';

// 本番で渡す browser.tabs・browser.storage が配線の型に適合することを型検査で確認する
const toTabEvents = (tabs: typeof browser.tabs): TabEvents => tabs;
const toStorageEvents = (storage: typeof browser.storage): StorageEvents => storage;
void [toTabEvents, toStorageEvents, browser];

/** fakeBrowser が実装していないイベント（tabs.onReplaced）のフェイク */
const createFakeEvent = <Args extends unknown[]>() => {
	const listeners = new Set<(...args: Args) => void>();
	const event: ExtensionEvent<(...args: Args) => void> = {
		addListener: (listener) => {
			listeners.add(listener);
		},
		removeListener: (listener) => {
			listeners.delete(listener);
		},
	};
	return {
		event,
		trigger: (...args: Args) => {
			for (const listener of listeners) {
				listener(...args);
			}
		},
	};
};

let onReplaced = createFakeEvent<[number, number]>();

/** chrome.tabs のイベントをフェイクで与える */
const fakeTabs = (): TabEvents => ({
	onRemoved: fakeBrowser.tabs.onRemoved,
	onUpdated: fakeBrowser.tabs.onUpdated,
	onReplaced: onReplaced.event,
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const BASE_TIME = Date.parse('2026-01-01T00:00:00.000Z');

const binding: GrantBinding = {
	accountId: 'account-1',
	resourceIds: ['file-a'],
	operation: 'TRASH',
	tabId: 7,
	documentId: 'document-1',
	operationId: uuid(9001),
	targetSnapshotHash: 'hash-1',
	policyRevision: 3,
};

/** 別タブ・別リビジョンの許可 */
const otherTabBinding: GrantBinding = {
	...binding,
	tabId: 8,
	operationId: uuid(9002),
	policyRevision: 4,
};

class MemoryLogSink implements LogSink {
	readonly entries: LogEntry[] = [];

	write(entry: LogEntry): Promise<void> {
		this.entries.push(entry);
		return Promise.resolve();
	}

	revocations(): { grantId: unknown; reason: unknown }[] {
		return this.entries
			.filter((entry) => entry.event === 'grant.revoked')
			.map((entry) => ({
				grantId: entry.context.grantId,
				reason: entry.context.revocationReason,
			}));
	}
}

/** Account Manager の切り替えイベントだけを持つフェイク */
const createFakeAccountManager = () => {
	const listeners = new Set<AccountSwitchListener>();
	return {
		onAccountSwitched: (listener: AccountSwitchListener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		emit: (tabId: number, previousAccountId: string, currentAccountId: string | null) => {
			for (const listener of listeners) {
				void listener({ tabId, previousAccountId, currentAccountId });
			}
		},
		listenerCount: () => listeners.size,
	};
};

const setup = () => {
	let logId = 0;
	let grantId = 0;
	const sink = new MemoryLogSink();
	const logger = createLogger({
		module: 'authorization',
		sink,
		extensionVersion: '1.0.0',
		now: () => BASE_TIME,
		generateId: () => uuid(++logId),
	});
	const deps = { logger, now: () => BASE_TIME, generateId: () => uuid(5000 + ++grantId) };
	const authorizationManager = createAuthorizationManager(deps);
	const accountManager = createFakeAccountManager();
	const onError = vi.fn();
	const stop = startGrantRevocationTriggers({
		authorizationManager,
		accountManager,
		tabs: fakeTabs(),
		storage: fakeBrowser.storage,
		onError,
	});
	return { authorizationManager, accountManager, sink, deps, onError, stop };
};

const issueOk = async (manager: AuthorizationManager, input: GrantBinding) => {
	const result = await manager.issue(input);
	if (!result.ok) {
		throw new Error(`issue failed: ${result.errorCode}`);
	}
	return result.grant;
};

/** 失効ログの記録（非同期）が終わるのを待つ */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	fakeBrowser.reset();
	onReplaced = createFakeEvent<[number, number]>();
});

describe('startGrantRevocationTriggers', () => {
	it('対象タブが閉じられると、そのタブの未消費許可だけを失効させ理由を記録する', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);
		const other = await issueOk(ctx.authorizationManager, otherTabBinding);

		await fakeBrowser.tabs.onRemoved.trigger(7, { windowId: 1, isWindowClosing: false });
		await settle();

		expect(await ctx.authorizationManager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_EXPIRED',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({
			event: 'grant.consume_rejected',
			context: { reason: 'revoked:TAB_CLOSED' },
		});
		expect(ctx.sink.revocations()).toEqual([{ grantId: grant.id, reason: 'TAB_CLOSED' }]);
		expect((await ctx.authorizationManager.consume(other.id, otherTabBinding)).ok).toBe(true);
		expect(ctx.onError).not.toHaveBeenCalled();
	});

	it.each([
		['読み込み開始（ページ遷移・再読み込み）', { status: 'loading' as const }],
		['URL の変更（Drive 内の遷移）', { url: 'https://drive.google.com/drive/folders/x' }],
		['タブの破棄', { discarded: true }],
	])('%s で対象タブの許可を失効させる', async (_label, changeInfo) => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);

		const tab = await fakeBrowser.tabs.create({});
		await fakeBrowser.tabs.onUpdated.trigger(7, changeInfo, tab);
		await settle();

		expect(ctx.sink.revocations()).toEqual([{ grantId: grant.id, reason: 'PAGE_NAVIGATED' }]);
		expect((await ctx.authorizationManager.consume(grant.id, binding)).ok).toBe(false);
	});

	it('タイトル等の遷移でない更新では失効させない', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);

		const tab = await fakeBrowser.tabs.create({});
		await fakeBrowser.tabs.onUpdated.trigger(7, { status: 'complete', title: 'Drive' }, tab);
		await settle();

		expect(ctx.sink.revocations()).toEqual([]);
		expect((await ctx.authorizationManager.consume(grant.id, binding)).ok).toBe(true);
	});

	it('タブが置き換えられると、置き換え前のタブの許可を失効させる', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);

		onReplaced.trigger(99, 7);
		await settle();

		expect(ctx.sink.revocations()).toEqual([{ grantId: grant.id, reason: 'TAB_REPLACED' }]);
	});

	it('アカウントが切り替わると、そのタブの許可を失効させる（AC-028）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);
		const other = await issueOk(ctx.authorizationManager, otherTabBinding);

		ctx.accountManager.emit(7, 'account-1', 'account-2');
		await settle();

		expect(ctx.sink.revocations()).toEqual([{ grantId: grant.id, reason: 'ACCOUNT_SWITCHED' }]);
		expect((await ctx.authorizationManager.consume(grant.id, binding)).ok).toBe(false);
		expect((await ctx.authorizationManager.consume(other.id, otherTabBinding)).ok).toBe(true);
	});

	it('保護設定リビジョンが変わると、新しいリビジョン以外の許可を失効させる（AC-036）', async () => {
		const ctx = setup();
		const stale = await issueOk(ctx.authorizationManager, binding);
		const current = await issueOk(ctx.authorizationManager, otherTabBinding);

		await fakeBrowser.storage.local.set({ protectionRevision: 4 });
		await settle();

		expect(ctx.sink.revocations()).toEqual([
			{ grantId: stale.id, reason: 'PROTECTION_SETTINGS_CHANGED' },
		]);
		expect((await ctx.authorizationManager.consume(stale.id, binding)).ok).toBe(false);
		expect((await ctx.authorizationManager.consume(current.id, otherTabBinding)).ok).toBe(true);
	});

	it('保護設定リビジョンが読めない値に変わった場合はすべての許可を失効させる（Fail Closed）', async () => {
		const ctx = setup();
		await issueOk(ctx.authorizationManager, binding);
		await issueOk(ctx.authorizationManager, otherTabBinding);

		await fakeBrowser.storage.local.set({ protectionRevision: 'broken' });
		await settle();

		expect(ctx.sink.revocations()).toHaveLength(2);
	});

	it('保護設定以外のストレージ変更では失効させない', async () => {
		const ctx = setup();
		await issueOk(ctx.authorizationManager, binding);

		await fakeBrowser.storage.local.set({ generalSettings: { language: 'ja', theme: 'dark' } });
		await settle();

		expect(ctx.sink.revocations()).toEqual([]);
	});

	it('Service Worker の再起動後は、以前の許可を復元・消費できない（AC-029・AC-030、TG-009）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);
		ctx.stop();

		// 再起動後の Service Worker は新しいインスタンスを作り直して配線する
		const restarted = createAuthorizationManager(ctx.deps);
		startGrantRevocationTriggers({
			authorizationManager: restarted,
			accountManager: createFakeAccountManager(),
			tabs: fakeTabs(),
			storage: fakeBrowser.storage,
			onError: ctx.onError,
		});

		expect(await restarted.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
	});

	it('解除後はイベントを受け取っても失効させない', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx.authorizationManager, binding);
		ctx.stop();
		expect(ctx.accountManager.listenerCount()).toBe(0);

		await fakeBrowser.tabs.onRemoved.trigger(7, { windowId: 1, isWindowClosing: false });
		ctx.accountManager.emit(7, 'account-1', null);
		await settle();

		expect((await ctx.authorizationManager.consume(grant.id, binding)).ok).toBe(true);
	});

	it('失効処理が reject した場合は onError に通知する', async () => {
		const error = new Error('unexpected');
		const onError = vi.fn();
		startGrantRevocationTriggers({
			authorizationManager: { revoke: () => Promise.reject(error) },
			accountManager: createFakeAccountManager(),
			tabs: fakeTabs(),
			storage: fakeBrowser.storage,
			onError,
		});

		await fakeBrowser.tabs.onRemoved.trigger(7, { windowId: 1, isWindowClosing: false });
		await settle();

		expect(onError).toHaveBeenCalledWith(error);
	});
});

describe('isNavigationChange', () => {
	it.each([
		[{ status: 'loading' }, true],
		[{ url: 'https://drive.google.com/' }, true],
		[{ discarded: true }, true],
		[{ status: 'complete' }, false],
		[{ title: 'Drive', favIconUrl: 'x' }, false],
		[{ discarded: false }, false],
		// 判定できない値は遷移とみなす（Fail Closed）
		[null, true],
		[{ status: 1 }, true],
	])('%j → %s', (changeInfo, expected) => {
		expect(isNavigationChange(changeInfo)).toBe(expected);
	});
});

describe('extractProtectionRevisionChange', () => {
	it.each<[unknown, string, number | 'unknown' | null]>([
		[{ protectionRevision: { oldValue: 1, newValue: 2 } }, 'local', 2],
		[{ protectionRevision: { oldValue: 1, newValue: 2 } }, 'sync', null],
		[{ generalSettings: { newValue: {} } }, 'local', null],
		[{ protectionRevision: { oldValue: 1 } }, 'local', 'unknown'],
		[{ protectionRevision: { newValue: -1 } }, 'local', 'unknown'],
		[{ protectionRevision: 'broken' }, 'local', 'unknown'],
		[null, 'local', 'unknown'],
	])('%j (%s) → %s', (changes, areaName, expected) => {
		expect(extractProtectionRevisionChange(changes, areaName)).toBe(expected);
	});
});
