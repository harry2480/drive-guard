import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import { AppError } from '@/src/errors/app-error';
import { createProtectedResourceChanges } from '@/src/operations/protected-resource-changes';
import {
	createProtectedResourceGateway,
	type RegisterByUrlInput,
} from '@/src/operations/protected-resource-gateway';
import { createSettingsChangeGate } from '@/src/operations/settings-change-gate';
import type { GoogleAccount } from '@/src/schemas/google-account';
import { createDataStore } from '@/src/storage/data-store';
import { createProtectedResourceRepository } from '@/src/storage/protected-resource-repository';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import {
	createTestDatabase,
	createTestKeyValueStorage,
	createTestStorageLog,
	protectedResource,
	uuid,
} from '../helpers/storage-test-setup';

const db = createTestDatabase();

const T0 = Date.parse('2026-02-01T00:00:00.000Z');

const folderInput: RegisterByUrlInput = {
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	displayName: '',
};

const account: GoogleAccount = {
	id: 'account-1',
	email: 'user@example.com',
	displayName: null,
	firstSeenAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: null,
	identificationStatus: 'identified',
};

const setup = () => {
	const { storageLog } = createTestStorageLog();
	const { logger } = storageLog;
	const settingsStore = createSettingsStore({ storage: createTestKeyValueStorage(), storageLog });
	const dataStore = createDataStore({ db, storageLog });
	let idCount = 0;
	const generateId = () => uuid(3000 + ++idCount);
	const now = () => T0;
	const repository = createProtectedResourceRepository({
		dataStore,
		settingsStore,
		logger,
		now,
		generateId,
	});
	const authorizationManager = createAuthorizationManager({ logger, now, generateId });
	const gate = createSettingsChangeGate({ authorizationManager, logger });
	const changes = createProtectedResourceChanges({ repository, gate, logger });
	const gateway = createProtectedResourceGateway({
		loadResources: () => dataStore.getAll('protectedResources'),
		loadAccounts: async () => [account],
		changes,
	});
	return { gateway, repository, authorizationManager };
};

describe('createProtectedResourceGateway', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, protectionRevision: 3 });
	});

	afterEach(async () => {
		await db.table('protectedResources').clear();
	});

	it('保護対象と識別済みアカウントをまとめて返す', async () => {
		const { gateway } = setup();
		await gateway.register(folderInput);
		const overview = await gateway.load();
		expect(overview.accounts).toEqual([account]);
		expect(overview.resources).toHaveLength(1);
	});

	describe('URL 入力による登録（FR-002）', () => {
		it('画面で確認できないため未確認・祖先未記録として登録する', async () => {
			const { gateway } = setup();
			const outcome = await gateway.register(folderInput);
			expect(outcome).toMatchObject({
				status: 'registered',
				resource: {
					resourceId: 'folder-1',
					verificationStatus: 'unknown',
					lastVerifiedAt: null,
					ancestorIds: [],
					ancestorsComplete: false,
					ancestorsRecordedAt: null,
				},
			});
		});

		it('同じ対象の重複登録は既存の保護対象を返す', async () => {
			const { gateway } = setup();
			const first = await gateway.register(folderInput);
			const second = await gateway.register(folderInput);
			expect(first.status).toBe('registered');
			expect(second).toMatchObject({ status: 'duplicate', existing: { resourceId: 'folder-1' } });
		});
	});

	describe('解除・縮小（#47 の認証ゲート経由）', () => {
		it('認証許可がなければ解除せず、認証が必要な範囲を返す', async () => {
			const { gateway, repository } = setup();
			const registered = await gateway.register(folderInput);
			if (registered.status !== 'registered') throw new Error('登録できない');
			const outcome = await gateway.remove(registered.resource.id, null);
			expect(outcome).toEqual({
				status: 'auth_required',
				operationType: 'REMOVE_PROTECTION',
				scope: { accountId: 'account-1', resourceIds: ['folder-1'] },
			});
			await expect(repository.get(registered.resource.id)).resolves.toBeDefined();
		});

		it('一致する認証許可があれば解除する', async () => {
			const { gateway, repository, authorizationManager } = setup();
			const registered = await gateway.register(folderInput);
			if (registered.status !== 'registered') throw new Error('登録できない');
			const binding = {
				accountId: 'account-1',
				resourceIds: ['folder-1'],
				operation: 'REMOVE_PROTECTION' as const,
				tabId: 1,
				documentId: 'options-document',
				operationId: uuid(9001),
				targetSnapshotHash: 'hash-1',
				policyRevision: 4,
			};
			const issued = await authorizationManager.issue(binding);
			if (!issued.ok) throw new Error('認証許可を発行できない');
			const outcome = await gateway.remove(registered.resource.id, {
				grantId: issued.grant.id,
				binding,
			});
			expect(outcome).toMatchObject({ status: 'removed', resource: { resourceId: 'folder-1' } });
			await expect(repository.get(registered.resource.id)).resolves.toBeUndefined();
		});

		it('操作の異なる認証許可では変更を拒否する', async () => {
			const { gateway } = setup();
			const registered = await gateway.register(folderInput);
			if (registered.status !== 'registered') throw new Error('登録できない');
			const outcome = await gateway.changeProtectionMode(registered.resource.id, 'self', {
				grantId: uuid(1),
				binding: {
					accountId: 'account-1',
					resourceIds: ['folder-1'],
					operation: 'REMOVE_PROTECTION',
					tabId: 1,
					documentId: 'options-document',
					operationId: uuid(9001),
					targetSnapshotHash: 'hash-1',
					policyRevision: 4,
				},
			});
			expect(outcome).toEqual({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
		});

		it('保護範囲の縮小は認証を求め、拡大は認証なしで適用する', async () => {
			const { gateway } = setup();
			const registered = await gateway.register({ ...folderInput, protectionMode: 'self' });
			if (registered.status !== 'registered') throw new Error('登録できない');
			const widened = await gateway.changeProtectionMode(registered.resource.id, 'recursive', null);
			expect(widened).toMatchObject({
				status: 'updated',
				resource: { protectionMode: 'recursive' },
			});
			const reduced = await gateway.changeProtectionMode(registered.resource.id, 'self', null);
			expect(reduced).toMatchObject({
				status: 'auth_required',
				operationType: 'REDUCE_PROTECTION',
			});
		});

		it('対象が見つからなければ not_found を返す', async () => {
			const { gateway } = setup();
			await expect(gateway.remove(uuid(4040), null)).resolves.toEqual({ status: 'not_found' });
		});
	});

	describe('変更処理が接続されていない場合', () => {
		it('一覧は取得でき、登録・変更・解除は適用せずに reject する', async () => {
			const loadResources = vi.fn().mockResolvedValue([protectedResource()]);
			const gateway = createProtectedResourceGateway({
				loadResources,
				loadAccounts: async () => [],
				changes: null,
			});
			await expect(gateway.load()).resolves.toMatchObject({
				resources: [{ resourceId: 'folder-1' }],
			});
			await expect(gateway.register(folderInput)).rejects.toBeInstanceOf(AppError);
			await expect(gateway.changeProtectionMode(uuid(1), 'self', null)).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
			await expect(gateway.remove(uuid(1), null)).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
		});

		it('一覧の取得に失敗した場合は reject する', async () => {
			const gateway = createProtectedResourceGateway({
				loadResources: () => Promise.reject(new Error('読み込み失敗')),
				loadAccounts: async () => [],
				changes: null,
			});
			await expect(gateway.load()).rejects.toThrow('読み込み失敗');
		});
	});
});
