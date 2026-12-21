import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	ACCOUNT_EVENTS,
	type AccountManager,
	type AccountSwitchEvent,
	createAccountManager,
} from '@/src/accounts/account-manager';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createDataStore, type DataStore } from '@/src/storage/data-store';
import { createTestDatabase, createTestStorageLog, uuid } from '../helpers/storage-test-setup';
import {
	indexOnlyScreen,
	malformedEmailScreen,
	personalAccountReorderedScreen,
	personalAccountScreen,
	workspaceAccountScreen,
} from './fixtures';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const TAB_A = 101;
const TAB_B = 202;

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

const setup = (options: { wrapStore?: (store: DataStore) => DataStore } = {}) => {
	const db = createTestDatabase();
	opened.push(db);
	const { storageLog } = createTestStorageLog();
	const baseStore = createDataStore({ db, storageLog });
	const dataStore = options.wrapStore?.(baseStore) ?? baseStore;
	const sink = new InMemoryLogSink();
	let logId = 0;
	const logger = createLogger({
		module: 'accounts',
		sink,
		extensionVersion: '0.0.0',
		now: () => T0,
		generateId: () => uuid(9000 + ++logId),
	});
	let clock = T0;
	let accountId = 0;
	const manager = createAccountManager({
		dataStore,
		logger,
		now: () => clock,
		generateId: () => uuid(++accountId),
	});
	const switches: AccountSwitchEvent[] = [];
	manager.onAccountSwitched((event) => {
		switches.push(event);
	});
	return {
		manager,
		dataStore: baseStore,
		sink,
		switches,
		advance: (ms: number) => {
			clock += ms;
		},
	};
};

const identifiedId = async (manager: AccountManager, tabId: number, observation: unknown) => {
	const result = await manager.identify(tabId, observation);
	if (result.status !== 'identified') throw new Error('identified ではありません');
	return result.account.id;
};

describe('createAccountManager', () => {
	describe('識別と保持', () => {
		it('画面の識別情報からアカウントを識別し、保存する', async () => {
			const { manager, dataStore } = setup();
			const result = await manager.identify(TAB_A, personalAccountScreen);

			const expected = {
				id: uuid(1),
				email: 'alice@example.com',
				displayName: 'Alice Example',
				firstSeenAt: '2026-01-01T00:00:00.000Z',
				lastVerifiedAt: '2026-01-01T00:00:00.000Z',
				identificationStatus: 'identified',
			};
			expect(result).toEqual({ status: 'identified', account: expected });
			expect(manager.getCurrentAccount(TAB_A)).toEqual({ status: 'identified', account: expected });
			expect(await dataStore.getAll('googleAccounts')).toEqual([expected]);
		});

		it('同じメールアドレスは表示上のアカウント番号が変わっても同じアカウントとして扱う', async () => {
			const { manager, advance } = setup();
			const first = await identifiedId(manager, TAB_A, personalAccountScreen);
			advance(60_000);
			const result = await manager.identify(TAB_B, personalAccountReorderedScreen);

			expect(result).toMatchObject({
				status: 'identified',
				account: {
					id: first,
					// 表示名を取得できなかった場合は前回の値を残す
					displayName: 'Alice Example',
					firstSeenAt: '2026-01-01T00:00:00.000Z',
					lastVerifiedAt: '2026-01-01T00:01:00.000Z',
				},
			});
			expect(await manager.listAccounts()).toHaveLength(1);
		});

		it('アカウント ID は表示上のアカウント番号ではなく、拡張機能が発行した値を使う', async () => {
			const { manager } = setup();
			const id = await identifiedId(manager, TAB_A, personalAccountScreen);
			expect(id).toBe(uuid(1));
			expect(id).not.toBe(String(personalAccountScreen.accountIndex));
		});

		it('同じアカウント番号でもメールアドレスが異なれば別のアカウントとして扱う', async () => {
			const { manager } = setup();
			const alice = await identifiedId(manager, TAB_A, personalAccountScreen);
			const bob = await identifiedId(manager, TAB_B, {
				...workspaceAccountScreen,
				accountIndex: personalAccountScreen.accountIndex,
			});
			expect(bob).not.toBe(alice);
		});

		it('複数のアカウントを保持し、タブごとに操作中のアカウントを管理する', async () => {
			const { manager } = setup();
			const alice = await identifiedId(manager, TAB_A, personalAccountScreen);
			const bob = await identifiedId(manager, TAB_B, workspaceAccountScreen);

			expect((await manager.listAccounts()).map((account) => account.id).sort()).toEqual(
				[alice, bob].sort(),
			);
			expect(manager.getCurrentAccount(TAB_A)).toMatchObject({ account: { id: alice } });
			expect(manager.getCurrentAccount(TAB_B)).toMatchObject({ account: { id: bob } });
		});

		it('識別の結果をログに記録し、メールアドレスは記録しない', async () => {
			const { manager, sink } = setup();
			await manager.identify(TAB_A, personalAccountScreen);
			await manager.identify(TAB_A, indexOnlyScreen);

			expect(sink.entries.map((entry) => entry.event)).toEqual([
				ACCOUNT_EVENTS.identified,
				ACCOUNT_EVENTS.unresolved,
				ACCOUNT_EVENTS.switched,
			]);
			expect(sink.entries[0]).toMatchObject({
				result: 'SUCCESS',
				accountId: uuid(1),
				context: { tabId: TAB_A, created: true },
			});
			expect(sink.entries[1]).toMatchObject({
				level: 'WARN',
				result: 'FAILURE',
				errorCode: 'ACCOUNT_UNRESOLVED',
				context: { tabId: TAB_A, reason: 'EMAIL_MISSING' },
			});
			expect(JSON.stringify(sink.entries)).not.toContain('alice@example.com');
		});
	});

	describe('特定できない場合（AC-085）', () => {
		it('まだ識別していないタブは ACCOUNT_UNRESOLVED を返す', () => {
			const { manager } = setup();
			expect(manager.getCurrentAccount(TAB_A)).toEqual({
				status: 'unresolved',
				errorCode: 'ACCOUNT_UNRESOLVED',
				reason: 'NOT_OBSERVED',
			});
		});

		it.each([
			['アカウント番号だけの画面', indexOnlyScreen, 'EMAIL_MISSING'],
			['メールアドレスの抽出誤り', malformedEmailScreen, 'EMAIL_INVALID'],
			['形式に合わない入力', { email: 'alice@example.com' }, 'INVALID_OBSERVATION'],
		])(
			'%sでは ACCOUNT_UNRESOLVED を返し、アカウントを保存しない',
			async (_, observation, reason) => {
				const { manager } = setup();
				const expected = { status: 'unresolved', errorCode: 'ACCOUNT_UNRESOLVED', reason };
				expect(await manager.identify(TAB_A, observation)).toEqual(expected);
				expect(manager.getCurrentAccount(TAB_A)).toEqual(expected);
				expect(await manager.listAccounts()).toEqual([]);
			},
		);

		it('識別済みのタブでも、特定できない画面になれば ACCOUNT_UNRESOLVED に戻す', async () => {
			const { manager } = setup();
			await manager.identify(TAB_A, personalAccountScreen);
			await manager.identify(TAB_A, indexOnlyScreen);
			expect(manager.getCurrentAccount(TAB_A)).toMatchObject({
				status: 'unresolved',
				errorCode: 'ACCOUNT_UNRESOLVED',
			});
		});

		it('閉じたタブの状態を破棄し、以降は ACCOUNT_UNRESOLVED を返す', async () => {
			const { manager, switches } = setup();
			await manager.identify(TAB_A, personalAccountScreen);
			manager.clearTab(TAB_A);
			expect(manager.getCurrentAccount(TAB_A)).toMatchObject({ reason: 'NOT_OBSERVED' });
			expect(switches).toEqual([]);
		});

		it('保存に失敗した場合はタブを ACCOUNT_UNRESOLVED にし、エラーを返す', async () => {
			const failure = new AppError('STORAGE_WRITE_FAILED', 'write failed');
			let fail = false;
			const { manager, sink, switches } = setup({
				wrapStore: (store) => ({
					...store,
					transaction: (names, task, trace) =>
						fail ? Promise.reject(failure) : store.transaction(names, task, trace),
				}),
			});
			const alice = await identifiedId(manager, TAB_A, personalAccountScreen);
			fail = true;

			await expect(manager.identify(TAB_A, workspaceAccountScreen)).rejects.toBe(failure);
			expect(manager.getCurrentAccount(TAB_A)).toEqual({
				status: 'unresolved',
				errorCode: 'ACCOUNT_UNRESOLVED',
				reason: 'STORAGE_FAILED',
			});
			expect(switches).toEqual([
				{ tabId: TAB_A, previousAccountId: alice, currentAccountId: null },
			]);
			expect(
				sink.entries.find((entry) => entry.event === ACCOUNT_EVENTS.identifyFailed),
			).toMatchObject({ level: 'ERROR', result: 'FAILURE', errorCode: 'STORAGE_WRITE_FAILED' });
		});

		it('同じメールアドレスのアカウントが重複して保存されている場合は特定しない', async () => {
			const { manager, dataStore } = setup();
			const base = {
				email: 'alice@example.com',
				displayName: null,
				firstSeenAt: '2026-01-01T00:00:00.000Z',
				lastVerifiedAt: null,
				identificationStatus: 'identified' as const,
			};
			await dataStore.put('googleAccounts', { ...base, id: 'dup-1' });
			await dataStore.put('googleAccounts', { ...base, id: 'dup-2' });

			await expect(manager.identify(TAB_A, personalAccountScreen)).rejects.toMatchObject({
				code: 'STORAGE_READ_FAILED',
			});
			expect(manager.getCurrentAccount(TAB_A)).toMatchObject({ reason: 'STORAGE_FAILED' });
		});
	});

	describe('アカウント切り替えの通知（AC-028）', () => {
		it('同じタブで別のアカウントに切り替わったら切り替えイベントを発行する', async () => {
			const { manager, switches, sink } = setup();
			const alice = await identifiedId(manager, TAB_A, personalAccountScreen);
			const bob = await identifiedId(manager, TAB_A, workspaceAccountScreen);

			expect(switches).toEqual([{ tabId: TAB_A, previousAccountId: alice, currentAccountId: bob }]);
			expect(sink.entries.at(-1)).toMatchObject({
				event: ACCOUNT_EVENTS.switched,
				accountId: bob,
				context: { tabId: TAB_A, previousAccountId: alice, currentAccountId: bob },
			});
		});

		it('識別済みのアカウントが特定できなくなった場合も切り替えイベントを発行する', async () => {
			const { manager, switches } = setup();
			const alice = await identifiedId(manager, TAB_A, personalAccountScreen);
			await manager.identify(TAB_A, indexOnlyScreen);
			expect(switches).toEqual([
				{ tabId: TAB_A, previousAccountId: alice, currentAccountId: null },
			]);
		});

		it('同じアカウントの再識別、初回の識別、別タブの識別では発行しない', async () => {
			const { manager, switches } = setup();
			await manager.identify(TAB_A, indexOnlyScreen);
			await manager.identify(TAB_A, personalAccountScreen);
			await manager.identify(TAB_A, personalAccountReorderedScreen);
			await manager.identify(TAB_B, workspaceAccountScreen);
			expect(switches).toEqual([]);
		});

		it('購読を解除したリスナーには通知しない', async () => {
			const { manager } = setup();
			const listener = vi.fn();
			const unsubscribe = manager.onAccountSwitched(listener);
			unsubscribe();
			await manager.identify(TAB_A, personalAccountScreen);
			await manager.identify(TAB_A, workspaceAccountScreen);
			expect(listener).not.toHaveBeenCalled();
		});

		it('通知処理が失敗しても他のリスナーに通知し、失敗を記録してエラーを返す', async () => {
			const { manager, switches, sink } = setup();
			const failure = new Error('revoke failed');
			manager.onAccountSwitched(() => Promise.reject(failure));
			const after = vi.fn();
			manager.onAccountSwitched(after);
			await manager.identify(TAB_A, personalAccountScreen);

			const rejection = manager.identify(TAB_A, workspaceAccountScreen);
			await expect(rejection).rejects.toBeInstanceOf(AppError);
			await expect(rejection).rejects.toMatchObject({ cause: failure });
			expect(switches).toHaveLength(1);
			expect(after).toHaveBeenCalledTimes(1);
			// 切り替え後のアカウントは識別済みのまま保持する
			expect(manager.getCurrentAccount(TAB_A)).toMatchObject({ status: 'identified' });
			expect(
				sink.entries.find((entry) => entry.event === ACCOUNT_EVENTS.switchListenerFailed),
			).toMatchObject({ level: 'ERROR', result: 'FAILURE' });
		});
	});
});
