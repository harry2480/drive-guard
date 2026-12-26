import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccountManager } from '@/src/accounts/account-manager';
import type { SelectionReadResponse } from '@/src/messaging/selection-read-contract';
import type { AuthPort } from '@/src/operations/auth-request-port';
import { createHierarchyResolutionService } from '@/src/operations/hierarchy-resolution-service';
import {
	createSelectionRegistrationGateway,
	createSelectionRegistrationPortServer,
	SELECTION_PORT_EVENTS,
	SELECTION_REGISTRATION_PORT_NAME,
} from '@/src/operations/selection-registration-port';
import {
	createSelectionRegistrationService,
	SELECTION_REGISTRATION_EVENTS,
} from '@/src/operations/selection-registration-service';
import { createSettingsChangeGate } from '@/src/operations/settings-change-gate';
import { createDataStore } from '@/src/storage/data-store';
import { createProtectedResourceRepository } from '@/src/storage/protected-resource-repository';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import {
	createTestDatabase,
	createTestKeyValueStorage,
	createTestStorageLog,
	uuid,
} from '../helpers/storage-test-setup';

/**
 * ポップアップ側のゲートウェイから登録処理までを、実際の保存処理（fake-indexeddb）とつないで確認する。
 * Content Script の応答だけをフェイクにする。
 */

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const POPUP_URL = `chrome-extension://${EXTENSION_ID}/popup.html`;
const TAB_ID = 7;
const EMAIL = 'user@example.com';

const db = createTestDatabase();

const selected = (
	overrides: Partial<Extract<SelectionReadResponse, { status: 'SELECTED' }>> = {},
): SelectionReadResponse => ({
	status: 'SELECTED',
	resources: [
		{ resourceId: 'file-1', resourceType: 'file', name: '報告書', typeConfirmed: true },
		{ resourceId: 'folder-1', resourceType: 'folder', name: '資料', typeConfirmed: true },
	],
	screen: {
		viewType: 'FOLDER',
		currentFolderId: 'current',
		breadcrumbIds: ['parent', 'root'],
		breadcrumbComplete: true,
	},
	account: { email: EMAIL, displayName: 'テスト', accountIndex: 0 },
	...overrides,
});

/** 両端がつながった Port のフェイク */
const createPortPair = (sender: unknown, name = SELECTION_REGISTRATION_PORT_NAME) => {
	const create = () => ({
		message: [] as ((message: unknown) => void)[],
		disconnect: [] as (() => void)[],
	});
	const a = create();
	const b = create();
	const make = (own: typeof a, peer: typeof a): AuthPort => ({
		name,
		sender,
		postMessage: (message) => {
			const copy: unknown = structuredClone(message);
			for (const listener of peer.message) listener(copy);
		},
		onMessage: { addListener: (listener) => own.message.push(listener) },
		onDisconnect: { addListener: (listener) => own.disconnect.push(listener) },
		disconnect: () => {
			for (const listener of peer.disconnect) listener();
		},
	});
	return { client: make(a, b), server: make(b, a) };
};

const setup = (
	requestSelection: (tabId: number) => Promise<unknown>,
	options: { sender?: unknown; tabId?: number | null } = {},
) => {
	const { sink, storageLog } = createTestStorageLog();
	const { logger } = storageLog;
	let idCount = 0;
	const generateId = () => uuid(3000 + ++idCount);
	const now = () => Date.parse('2026-02-01T00:00:00.000Z');
	const dataStore = createDataStore({ db, storageLog });
	const settingsStore = createSettingsStore({ storage: createTestKeyValueStorage(), storageLog });
	const repository = createProtectedResourceRepository({
		dataStore,
		settingsStore,
		logger,
		now,
		generateId,
	});
	const service = createSelectionRegistrationService({
		requestSelection,
		accountManager: createAccountManager({ dataStore, logger, now, generateId }),
		repository,
		hierarchy: createHierarchyResolutionService({ repository, logger, now }),
		gate: createSettingsChangeGate({
			// 登録は保護を弱めないため、認証許可を消費しない
			authorizationManager: { consume: vi.fn().mockRejectedValue(new Error('unexpected')) },
			logger,
		}),
		ready: Promise.resolve(),
		logger,
		generateId,
	});
	const onError = vi.fn();
	const server = createSelectionRegistrationPortServer({
		service,
		extensionId: EXTENSION_ID,
		popupUrl: POPUP_URL,
		logger,
		onError,
	});
	const sender = 'sender' in options ? options.sender : { id: EXTENSION_ID, url: POPUP_URL };
	let clientPort: AuthPort | null = null;
	const gateway = createSelectionRegistrationGateway({
		connect: () => {
			const pair = createPortPair(sender);
			clientPort = pair.client;
			server.handleConnect(pair.server);
			return pair.client;
		},
		getActiveTabId: async () => (options.tabId === undefined ? TAB_ID : options.tabId),
		generateId,
	});
	const events = () => sink.entries.map((entry) => entry.event);
	return { gateway, service, settingsStore, events, onError, port: () => clientPort };
};

const stored = () => db.table('protectedResources').toArray();

beforeEach(async () => {
	fakeBrowser.reset();
	await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS });
	await db.open();
});
afterEach(async () => {
	await Promise.all(db.tables.map((table) => table.clear()));
});

describe('選択中のリソースの登録（FR-002、10.3）', () => {
	it('読み取った内容を確認し、選んだ保護方式で祖先・アカウントとともに登録する', async () => {
		const requestSelection = vi.fn(async () => selected());
		const { gateway, settingsStore, onError } = setup(requestSelection);

		expect(await gateway.load()).toEqual({
			status: 'READY',
			accountEmail: EMAIL,
			resources: [
				expect.objectContaining({
					resourceId: 'file-1',
					alreadyRegistered: false,
					ancestors: 'COMPLETE',
				}),
				expect.objectContaining({ resourceId: 'folder-1', ancestors: 'COMPLETE' }),
			],
		});
		expect(requestSelection).toHaveBeenCalledWith(TAB_ID);

		const before = await settingsStore.loadProtectionRevision();
		expect(
			await gateway.register([
				{ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' },
				{ resourceId: 'folder-1', resourceType: 'folder', protectionMode: 'recursive' },
			]),
		).toEqual([
			{ resourceId: 'file-1', status: 'REGISTERED' },
			{ resourceId: 'folder-1', status: 'REGISTERED' },
		]);
		const [account] = await db.table('googleAccounts').toArray();
		const resources = await stored();
		expect(resources).toHaveLength(2);
		expect(resources).toContainEqual(
			expect.objectContaining({
				accountId: account.id,
				resourceId: 'folder-1',
				protectionMode: 'recursive',
				displayName: '資料',
				verificationStatus: 'verified',
				ancestorIds: ['current', 'parent', 'root'],
				ancestorsComplete: true,
			}),
		);
		expect(await settingsStore.loadProtectionRevision()).not.toEqual(before);
		expect(onError).not.toHaveBeenCalled();
	});

	it('登録済みのリソースはその旨を返し、二重に登録しない', async () => {
		const { gateway } = setup(async () => selected());
		const choice = {
			resourceId: 'folder-1',
			resourceType: 'folder',
			protectionMode: 'self',
		} as const;
		await gateway.load();
		await gateway.register([choice]);

		const view = await gateway.load();
		expect(
			view.status === 'READY' &&
				view.resources.filter((item) => item.alreadyRegistered).map((item) => item.resourceId),
		).toEqual(['folder-1']);
		expect(await gateway.register([choice])).toEqual([
			{ resourceId: 'folder-1', status: 'DUPLICATE' },
		]);
		expect(await stored()).toHaveLength(1);
	});

	it.each([
		[
			'パンくずがルートまでない',
			'PARTIAL',
			{
				viewType: 'FOLDER',
				currentFolderId: 'current',
				breadcrumbIds: ['parent'],
				breadcrumbComplete: false,
			},
			['current', 'parent'],
		],
		[
			'検索結果',
			'NONE',
			{ viewType: 'SEARCH', currentFolderId: null, breadcrumbIds: [], breadcrumbComplete: false },
			[],
		],
	] as const)(
		'祖先が不完全な場合（%s）は %s と示し、不完全として記録する',
		async (_, coverage, screen, ancestorIds) => {
			const { gateway } = setup(async () =>
				selected({ screen: { ...screen, breadcrumbIds: [...screen.breadcrumbIds] } }),
			);
			expect(await gateway.load()).toMatchObject({
				resources: [{ ancestors: coverage }, { ancestors: coverage }],
			});
			await gateway.register([
				{ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' },
			]);
			expect(await stored()).toEqual([
				expect.objectContaining({ ancestorIds, ancestorsComplete: false }),
			]);
		},
	);

	it('種別を画面で確認できた場合は、異なる種別での登録を拒否する', async () => {
		const { gateway, events } = setup(async () => selected());
		await gateway.load();
		expect(
			await gateway.register([
				{ resourceId: 'folder-1', resourceType: 'file', protectionMode: 'self' },
				{ resourceId: 'not-selected', resourceType: 'file', protectionMode: 'self' },
				{ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' },
			]),
		).toEqual([
			{ resourceId: 'folder-1', status: 'FAILED' },
			{ resourceId: 'not-selected', status: 'FAILED' },
			{ resourceId: 'file-1', status: 'REGISTERED' },
		]);
		expect(events()).toContain(SELECTION_REGISTRATION_EVENTS.rejected);
	});

	it('種別を確認できない場合は利用者が選んだ種別で登録し、ショートカットは登録しない', async () => {
		const { gateway } = setup(async () =>
			selected({
				resources: [
					{ resourceId: 'unknown-1', resourceType: 'file', name: '不明', typeConfirmed: false },
					{ resourceId: 'link-1', resourceType: 'shortcut', name: 'リンク', typeConfirmed: true },
				],
			}),
		);
		await gateway.load();
		expect(
			await gateway.register([
				{ resourceId: 'unknown-1', resourceType: 'folder', protectionMode: 'recursive' },
				{ resourceId: 'link-1', resourceType: 'file', protectionMode: 'self' },
			]),
		).toEqual([
			{ resourceId: 'unknown-1', status: 'REGISTERED' },
			{ resourceId: 'link-1', status: 'FAILED' },
		]);
	});

	it('種別と合わない保護方式の登録は失敗として返し、保存しない', async () => {
		const { gateway } = setup(async () => selected());
		await gateway.load();
		expect(
			await gateway.register([
				{ resourceId: 'file-1', resourceType: 'file', protectionMode: 'recursive' },
			]),
		).toEqual([{ resourceId: 'file-1', status: 'FAILED' }]);
		expect(await stored()).toEqual([]);
	});

	it.each([
		['タブから応答がない', async () => Promise.reject(new Error('no receiver')), 'UNREACHABLE'],
		['応答が空', async () => undefined, 'UNREACHABLE'],
		['応答が契約に合わない', async () => ({ status: 'SELECTED' }), 'INVALID_TARGET'],
		['選択がない', async () => ({ status: 'UNAVAILABLE', reason: 'NO_TARGETS' }), 'NO_TARGETS'],
		[
			'アカウントを特定できない',
			async () => selected({ account: { email: null, displayName: null, accountIndex: 0 } }),
			'ACCOUNT_UNRESOLVED',
		],
	])('%s場合は %s 以外の処理をせず、登録も受け付けない', async (_, requestSelection, reason) => {
		const { gateway } = setup(requestSelection);
		expect(await gateway.load()).toEqual({ status: 'UNAVAILABLE', reason });
		await expect(
			gateway.register([{ resourceId: 'file-1', resourceType: 'file', protectionMode: 'self' }]),
		).rejects.toMatchObject({ code: 'RESOURCE_UNRESOLVED' });
		expect(await stored()).toEqual([]);
	});

	it('表示中のタブがない場合は読み取れないと返す', async () => {
		const { gateway } = setup(async () => selected(), { tabId: null });
		expect(await gateway.load()).toEqual({ status: 'UNAVAILABLE', reason: 'UNREACHABLE' });
	});

	it('ポップアップ以外からの接続と、形式が不正な要求を拒否する', async () => {
		const requestSelection = vi.fn(async () => selected());
		for (const sender of [
			undefined,
			{ id: 'other', url: POPUP_URL },
			{ id: EXTENSION_ID, url: 'https://drive.google.com/popup.html' },
			{ id: EXTENSION_ID, url: `chrome-extension://${EXTENSION_ID}/options.html` },
		]) {
			const { service } = setup(requestSelection);
			const { storageLog } = createTestStorageLog();
			const server = createSelectionRegistrationPortServer({
				service,
				extensionId: EXTENSION_ID,
				popupUrl: POPUP_URL,
				logger: storageLog.logger,
				onError: vi.fn(),
			});
			const pair = createPortPair(sender);
			const disconnected = vi.fn();
			pair.client.onDisconnect.addListener(disconnected);
			server.handleConnect(pair.server);
			expect(disconnected).toHaveBeenCalledOnce();
			pair.client.postMessage({ id: uuid(1), type: 'LOAD', tabId: TAB_ID });
		}
		const { gateway, port, events } = setup(requestSelection);
		await gateway.load();
		requestSelection.mockClear();
		port()?.postMessage({ id: uuid(2), type: 'LOAD', tabId: 'x' });
		await vi.waitFor(() => expect(events()).toContain(SELECTION_PORT_EVENTS.rejected));
		expect(requestSelection).not.toHaveBeenCalled();
	});
});
