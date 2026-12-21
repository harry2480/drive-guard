import { describe, expect, it, vi } from 'vitest';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import {
	createProtectionSettingsTransfer,
	MAX_IMPORT_FILE_BYTES,
	PROTECTION_SETTINGS_TRANSFER_EVENTS,
	type ProtectedResourceSource,
} from '@/src/operations/protection-settings-transfer';
import { createSettingsChangeGate } from '@/src/operations/settings-change-gate';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import {
	PROTECTION_SETTINGS_FILE_FORMAT,
	PROTECTION_SETTINGS_SCHEMA_VERSION,
	parseProtectionSettingsFile,
} from '@/src/schemas/protection-settings-file';
import type {
	ProtectedResourceRepository,
	RegisterProtectedResourceInput,
	RegisterProtectedResourceResult,
} from '@/src/storage/protected-resource-repository';
import { protectedResource, uuid } from '../helpers/storage-test-setup';

const T0 = Date.parse('2026-03-01T12:34:56.789Z');

/** テスト用の固定値。実在の秘密情報ではない */
const SECRET_LIKE_FIELDS = {
	passwordHash: 'argon2id$fake-hash',
	recoveryCodes: ['fake-recovery-code'],
	credentialSecret: 'fake-secret',
	grantId: uuid(9999),
};

const fileOf = (protectedResources: readonly Record<string, unknown>[]) =>
	new Blob([
		JSON.stringify({
			format: PROTECTION_SETTINGS_FILE_FORMAT,
			schemaVersion: PROTECTION_SETTINGS_SCHEMA_VERSION,
			exportedAt: '2026-02-01T00:00:00.000Z',
			protectedResources,
		}),
	]);

const entry = (overrides: Record<string, unknown> = {}) => ({
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	displayName: 'インポートしたフォルダ',
	...overrides,
});

/** 保存済みの保護対象をメモリに持つフェイクのリポジトリ */
const createFakeStore = (initial: readonly ProtectedResource[]) => {
	const resources = new Map(initial.map((resource) => [resource.id, resource]));
	let id = 100;
	const source: ProtectedResourceSource = {
		listAll: vi.fn(() => Promise.resolve([...resources.values()])),
	};
	const register = vi.fn(
		(input: RegisterProtectedResourceInput): Promise<RegisterProtectedResourceResult> => {
			const resource = protectedResource({
				...input,
				id: uuid(++id),
				ancestorIds: [],
				ancestorsComplete: false,
			});
			resources.set(resource.id, resource);
			return Promise.resolve({ status: 'registered', resource, revision: id });
		},
	);
	const updateProtectionMode = vi.fn(
		(resourceId: string, protectionMode: ProtectedResource['protectionMode']) => {
			const found = resources.get(resourceId);
			if (found === undefined) {
				return Promise.resolve({ status: 'not_found' as const });
			}
			const resource = { ...found, protectionMode };
			resources.set(resourceId, resource);
			return Promise.resolve({ status: 'updated' as const, resource, revision: id });
		},
	);
	const repository: Pick<ProtectedResourceRepository, 'register' | 'updateProtectionMode'> = {
		register,
		updateProtectionMode,
	};
	return { source, repository, register, updateProtectionMode, resources };
};

const setup = (initial: readonly ProtectedResource[] = []) => {
	let id = 0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'operations',
		sink,
		extensionVersion: '1.0.0',
		now: () => T0,
		generateId: () => uuid(++id),
	});
	const authorizationManager = createAuthorizationManager({
		logger,
		now: () => T0,
		generateId: () => uuid(++id),
	});
	const store = createFakeStore(initial);
	const transfer = createProtectionSettingsTransfer({
		source: store.source,
		repository: store.repository,
		gate: createSettingsChangeGate({ authorizationManager, logger }),
		logger,
		now: () => T0,
	});
	const transferEntries = (event: string) =>
		sink.entries.filter((logEntry) => logEntry.event === event);
	return { transfer, store, sink, authorizationManager, transferEntries };
};

const reduceBinding = (resourceIds: string[]): GrantBinding => ({
	accountId: 'extension-settings',
	resourceIds,
	operation: 'REDUCE_PROTECTION',
	tabId: 1,
	documentId: 'options-document',
	operationId: uuid(8001),
	targetSnapshotHash: 'hash-1',
	policyRevision: 1,
});

describe('exportToFile', () => {
	it('保護ルールの項目だけを JSON に出力し、秘密情報・端末固有の情報を含めない（AC-072）', async () => {
		// 読み出し元が想定外の項目を持っていても出力しない
		const stored = {
			...protectedResource({ id: uuid(1), ancestorIds: ['parent-1'] }),
			...SECRET_LIKE_FIELDS,
		};
		const { transfer, transferEntries } = setup([stored]);

		const file = await transfer.exportToFile();
		const text = await file.blob.text();
		const json: unknown = JSON.parse(text);

		expect(file.fileName).toBe('drive-guard-protection-settings-20260301T123456Z.json');
		expect(file.blob.type).toBe('application/json');
		expect(file.count).toBe(1);
		expect(json).toEqual({
			format: PROTECTION_SETTINGS_FILE_FORMAT,
			schemaVersion: PROTECTION_SETTINGS_SCHEMA_VERSION,
			exportedAt: '2026-03-01T12:34:56.789Z',
			protectedResources: [
				{
					accountId: 'account-1',
					resourceType: 'folder',
					resourceId: 'folder-1',
					protectionMode: 'recursive',
					displayName: 'テストフォルダ',
				},
			],
		});
		for (const value of ['fake-hash', 'fake-recovery-code', 'fake-secret', uuid(9999), uuid(1)]) {
			expect(text).not.toContain(value);
		}
		// 出力したファイルはそのままインポートできる
		expect(parseProtectionSettingsFile(text).ok).toBe(true);
		expect(
			transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.export).map((e) => e.result),
		).toEqual(['STARTED', 'SUCCESS']);
	});

	it('読み出しに失敗した場合は記録してエラーコード付きで reject する', async () => {
		const { transfer, store, transferEntries } = setup();
		vi.mocked(store.source.listAll).mockRejectedValueOnce(
			new AppError('STORAGE_READ_FAILED', 'IndexedDB unavailable'),
		);

		await expect(transfer.exportToFile()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.export).at(-1)).toMatchObject({
			result: 'FAILURE',
			errorCode: 'STORAGE_READ_FAILED',
		});
	});
});

describe('importFromFile', () => {
	it('既存設定とマージし、新しい保護対象は確認状態 unknown で登録する（AC-073）', async () => {
		const existing = protectedResource({
			id: uuid(1),
			resourceId: 'folder-1',
			protectionMode: 'self',
		});
		const kept = protectedResource({ id: uuid(2), resourceId: 'folder-kept' });
		const { transfer, store, transferEntries } = setup([existing, kept]);

		const result = await transfer.importFromFile(
			fileOf([
				entry({ resourceId: 'folder-1', protectionMode: 'recursive' }),
				entry({ resourceId: 'folder-new', protectionMode: 'self' }),
			]),
			null,
		);

		expect(result).toEqual({
			status: 'applied',
			summary: { added: 1, updated: 1, unchanged: 0, skipped: 0 },
		});
		expect(store.register).toHaveBeenCalledWith(
			{
				accountId: 'account-1',
				resourceType: 'folder',
				resourceId: 'folder-new',
				protectionMode: 'self',
				displayName: 'インポートしたフォルダ',
				verificationStatus: 'unknown',
			},
			expect.anything(),
		);
		expect(store.updateProtectionMode).toHaveBeenCalledWith(
			uuid(1),
			'recursive',
			expect.anything(),
		);
		// ファイルにない既存の保護対象は残す
		expect(store.resources.get(uuid(2))).toEqual(kept);
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.import).at(-1)).toMatchObject({
			result: 'SUCCESS',
		});
		expect(transferEntries('settings_change.apply').at(-1)).toMatchObject({ result: 'SUCCESS' });
	});

	it.each([
		['JSON でない', new Blob(['{']), 'invalid_json'],
		[
			'スキーマバージョンが違う',
			new Blob([JSON.stringify({ format: PROTECTION_SETTINGS_FILE_FORMAT, schemaVersion: 99 })]),
			'unsupported_version',
		],
		[
			'1件だけ不正',
			fileOf([entry({ resourceId: 'folder-ok' }), entry({ resourceType: 'unknown' })]),
			'invalid_schema',
		],
	])('不正なファイル（%s）は全体を中止し、何も変更しない（AC-074）', async (_, file, reason) => {
		const { transfer, store, transferEntries } = setup([protectedResource()]);

		const result = await transfer.importFromFile(file, null);

		expect(result).toEqual({ status: 'invalid', errorCode: 'IMPORT_VALIDATION_FAILED', reason });
		expect(store.register).not.toHaveBeenCalled();
		expect(store.updateProtectionMode).not.toHaveBeenCalled();
		expect(store.source.listAll).not.toHaveBeenCalled();
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.import).at(-1)).toMatchObject({
			level: 'WARN',
			result: 'BLOCKED',
			errorCode: 'IMPORT_VALIDATION_FAILED',
			context: expect.objectContaining({ reason }),
		});
	});

	it('上限を超えるファイルは読み込まずに拒否する', async () => {
		const { transfer, store } = setup();
		const text = vi.fn(() => Promise.resolve(''));

		const result = await transfer.importFromFile({ size: MAX_IMPORT_FILE_BYTES + 1, text }, null);

		expect(result).toMatchObject({ status: 'invalid', reason: 'too_large' });
		expect(text).not.toHaveBeenCalled();
		expect(store.register).not.toHaveBeenCalled();
	});

	it('保護を縮小するインポートは認証許可がなければ何も変更せず auth_required を返す（AC-075）', async () => {
		const existing = protectedResource({ id: uuid(1), protectionMode: 'recursive' });
		const { transfer, store, transferEntries } = setup([existing]);

		const result = await transfer.importFromFile(
			fileOf([entry({ protectionMode: 'self' }), entry({ resourceId: 'folder-new' })]),
			null,
		);

		expect(result).toEqual({
			status: 'auth_required',
			scope: { accountId: 'extension-settings', resourceIds: ['account-1:folder:folder-1'] },
			weakenedCount: 1,
		});
		// 縮小を含むファイルは追加分も含めて適用しない
		expect(store.register).not.toHaveBeenCalled();
		expect(store.updateProtectionMode).not.toHaveBeenCalled();
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.import).at(-1)).toMatchObject({
			result: 'BLOCKED',
		});
	});

	it('縮小範囲に一致する認証許可を消費できた場合だけ適用する（AC-075）', async () => {
		const existing = protectedResource({ id: uuid(1), protectionMode: 'recursive' });
		const { transfer, store, authorizationManager } = setup([existing]);
		const binding = reduceBinding(['account-1:folder:folder-1']);
		const issued = await authorizationManager.issue(binding);
		if (!issued.ok) throw new Error('認証許可を発行できない');

		const result = await transfer.importFromFile(fileOf([entry({ protectionMode: 'self' })]), {
			grantId: issued.grant.id,
			binding,
		});

		expect(result).toEqual({
			status: 'applied',
			summary: { added: 0, updated: 1, unchanged: 0, skipped: 0 },
		});
		expect(store.resources.get(uuid(1))?.protectionMode).toBe('self');
	});

	it('縮小範囲と一致しない認証許可では適用せず、許可も消費しない', async () => {
		const existing = protectedResource({ id: uuid(1), protectionMode: 'recursive' });
		const { transfer, store, authorizationManager } = setup([existing]);
		const binding = reduceBinding(['account-1:folder:other']);
		const issued = await authorizationManager.issue(binding);
		if (!issued.ok) throw new Error('認証許可を発行できない');

		const result = await transfer.importFromFile(fileOf([entry({ protectionMode: 'self' })]), {
			grantId: issued.grant.id,
			binding,
		});

		expect(result).toEqual({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
		expect(store.updateProtectionMode).not.toHaveBeenCalled();
	});

	it('適用中に競合して反映できなかった保護対象を数える', async () => {
		const { transfer, store } = setup([protectedResource({ id: uuid(1), protectionMode: 'self' })]);
		store.register.mockResolvedValueOnce({
			status: 'duplicate',
			existing: protectedResource({ id: uuid(50), resourceId: 'folder-new' }),
		});
		store.updateProtectionMode.mockResolvedValueOnce({ status: 'not_found' });

		const result = await transfer.importFromFile(
			fileOf([entry({ resourceId: 'folder-new' }), entry({ protectionMode: 'recursive' })]),
			null,
		);

		expect(result).toEqual({
			status: 'applied',
			summary: { added: 0, updated: 0, unchanged: 0, skipped: 2 },
		});
	});

	it('保存に失敗した場合は記録して reject する', async () => {
		const { transfer, store, transferEntries } = setup();
		store.register.mockRejectedValueOnce(new AppError('STORAGE_WRITE_FAILED', 'quota'));

		await expect(transfer.importFromFile(fileOf([entry()]), null)).rejects.toMatchObject({
			code: 'STORAGE_WRITE_FAILED',
		});
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.import).at(-1)).toMatchObject({
			level: 'ERROR',
			result: 'FAILURE',
			errorCode: 'STORAGE_WRITE_FAILED',
		});
	});

	it('既存の保護設定を読み込めない場合は何も変更せずに reject する', async () => {
		const { transfer, store, transferEntries } = setup();
		vi.mocked(store.source.listAll).mockRejectedValueOnce(
			new AppError('STORAGE_READ_FAILED', 'IndexedDB unavailable'),
		);

		await expect(transfer.importFromFile(fileOf([entry()]), null)).rejects.toMatchObject({
			code: 'STORAGE_READ_FAILED',
		});
		expect(store.register).not.toHaveBeenCalled();
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.import).at(-1)).toMatchObject({
			result: 'FAILURE',
			errorCode: 'STORAGE_READ_FAILED',
		});
	});

	it('ファイルを読み込めない場合は記録して reject する', async () => {
		const { transfer, transferEntries } = setup();
		const error = new Error('read failed');

		await expect(
			transfer.importFromFile({ size: 10, text: () => Promise.reject(error) }, null),
		).rejects.toBe(error);
		expect(transferEntries(PROTECTION_SETTINGS_TRANSFER_EVENTS.import).at(-1)).toMatchObject({
			result: 'FAILURE',
		});
	});
});
