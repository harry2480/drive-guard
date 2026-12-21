import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import { createProtectedResourceChanges } from '@/src/operations/protected-resource-changes';
import {
	createSettingsChangeGate,
	SETTINGS_CHANGE_EVENT,
} from '@/src/operations/settings-change-gate';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { createDataStore } from '@/src/storage/data-store';
import {
	createProtectedResourceRepository,
	type RegisterProtectedResourceInput,
} from '@/src/storage/protected-resource-repository';
import { createSettingsStore, DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';
import {
	createTestDatabase,
	createTestKeyValueStorage,
	createTestStorageLog,
	uuid,
} from '../helpers/storage-test-setup';

const db = createTestDatabase();

const T0 = Date.parse('2026-02-01T00:00:00.000Z');

const folderInput: RegisterProtectedResourceInput = {
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	displayName: 'テストフォルダ',
	verificationStatus: 'verified',
};

const bindingFor = (
	resource: ProtectedResource,
	operation: GrantBinding['operation'],
): GrantBinding => ({
	accountId: resource.accountId,
	resourceIds: [resource.resourceId],
	operation,
	tabId: 1,
	documentId: 'options-document',
	operationId: uuid(9001),
	targetSnapshotHash: 'hash-1',
	policyRevision: 4,
});

const setup = () => {
	const { sink, storageLog } = createTestStorageLog();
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

	const registerFolder = async (input: RegisterProtectedResourceInput = folderInput) => {
		const result = await changes.register(input);
		if (result.status !== 'applied' || result.value.status !== 'registered') {
			throw new Error('保護対象を登録できない');
		}
		return result.value.resource;
	};
	const authorize = async (binding: GrantBinding) => {
		const issued = await authorizationManager.issue(binding);
		if (!issued.ok) throw new Error('認証許可を発行できない');
		return { grantId: issued.grant.id, binding };
	};
	return { changes, repository, sink, registerFolder, authorize };
};

describe('createProtectedResourceChanges', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, protectionRevision: 3 });
	});

	afterEach(async () => {
		await db.table('protectedResources').clear();
	});

	it('保護対象の追加は認証を要求しない', async () => {
		const { changes, repository } = setup();
		const result = await changes.register(folderInput);
		expect(result).toMatchObject({
			status: 'applied',
			value: { status: 'registered' },
			evaluation: { decision: 'ALLOW' },
		});
		await expect(repository.listByAccount('account-1')).resolves.toHaveLength(1);
	});

	describe('解除（AC-034）', () => {
		it('認証許可がなければ解除しない', async () => {
			const { changes, repository, registerFolder } = setup();
			const resource = await registerFolder();
			const result = await changes.remove(resource.id, null);
			expect(result).toMatchObject({
				status: 'auth_required',
				evaluation: { operationType: 'REMOVE_PROTECTION' },
			});
			await expect(repository.get(resource.id)).resolves.toEqual(resource);
		});

		it('認証許可を消費できた場合だけ解除する', async () => {
			const { changes, repository, registerFolder, authorize } = setup();
			const resource = await registerFolder();
			const authorization = await authorize(bindingFor(resource, 'REMOVE_PROTECTION'));
			const result = await changes.remove(resource.id, authorization);
			expect(result).toMatchObject({ status: 'applied', value: { status: 'removed' } });
			await expect(repository.get(resource.id)).resolves.toBeUndefined();
		});

		it('別の保護対象のための許可では解除しない', async () => {
			const { changes, repository, registerFolder, authorize } = setup();
			const resource = await registerFolder();
			const other = await registerFolder({ ...folderInput, resourceId: 'folder-2' });
			const authorization = await authorize(bindingFor(other, 'REMOVE_PROTECTION'));
			const result = await changes.remove(resource.id, authorization);
			expect(result).toMatchObject({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
			await expect(repository.get(resource.id)).resolves.toEqual(resource);
		});

		it('見つからない保護対象は記録して not_found を返す', async () => {
			const { changes, sink } = setup();
			await expect(changes.remove(uuid(7777), null)).resolves.toEqual({ status: 'not_found' });
			expect(sink.entries.filter((entry) => entry.event === SETTINGS_CHANGE_EVENT)).toEqual([
				expect.objectContaining({ result: 'FAILURE', errorCode: 'RESOURCE_NOT_FOUND' }),
			]);
		});
	});

	describe('保護モードの変更', () => {
		it('範囲の縮小は認証許可がなければ適用しない', async () => {
			const { changes, repository, registerFolder } = setup();
			const resource = await registerFolder();
			const result = await changes.updateProtectionMode(resource.id, 'self', null);
			expect(result).toMatchObject({
				status: 'auth_required',
				evaluation: { operationType: 'REDUCE_PROTECTION' },
			});
			await expect(repository.get(resource.id)).resolves.toMatchObject({
				protectionMode: 'recursive',
			});
		});

		it('範囲の縮小は認証許可を消費できた場合だけ適用する', async () => {
			const { changes, repository, registerFolder, authorize } = setup();
			const resource = await registerFolder();
			const authorization = await authorize(bindingFor(resource, 'REDUCE_PROTECTION'));
			const result = await changes.updateProtectionMode(resource.id, 'self', authorization);
			expect(result).toMatchObject({ status: 'applied', value: { status: 'updated' } });
			await expect(repository.get(resource.id)).resolves.toMatchObject({ protectionMode: 'self' });
		});

		it('範囲の拡大は認証を要求しない', async () => {
			const { changes, repository, registerFolder } = setup();
			const resource = await registerFolder({ ...folderInput, protectionMode: 'self' });
			const result = await changes.updateProtectionMode(resource.id, 'recursive', null);
			expect(result).toMatchObject({ status: 'applied', evaluation: { decision: 'ALLOW' } });
			await expect(repository.get(resource.id)).resolves.toMatchObject({
				protectionMode: 'recursive',
			});
		});

		it('見つからない保護対象は not_found を返す', async () => {
			const { changes } = setup();
			await expect(changes.updateProtectionMode(uuid(7777), 'self', null)).resolves.toEqual({
				status: 'not_found',
			});
		});
	});
});
