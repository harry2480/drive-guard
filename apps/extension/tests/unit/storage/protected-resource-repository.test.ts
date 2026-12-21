import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LogEntry } from '@/src/schemas/log-entry';
import { createDataStore } from '@/src/storage/data-store';
import {
	createProtectedResourceRepository,
	PROTECTED_RESOURCE_EVENTS,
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
const ISO = (ms: number) => new Date(ms).toISOString();

const setup = (storage = createTestKeyValueStorage()) => {
	const { sink, storageLog } = createTestStorageLog();
	const settingsStore = createSettingsStore({ storage, storageLog });
	const dataStore = createDataStore({ db, storageLog });
	let time = T0;
	let idCount = 0;
	const repository = createProtectedResourceRepository({
		dataStore,
		settingsStore,
		logger: storageLog.logger,
		now: () => time,
		generateId: () => uuid(2000 + ++idCount),
	});
	return {
		repository,
		settingsStore,
		sink,
		advance: (ms: number) => {
			time += ms;
		},
	};
};

const folderInput = (
	overrides: Partial<RegisterProtectedResourceInput> = {},
): RegisterProtectedResourceInput => ({
	accountId: 'account-1',
	resourceType: 'folder',
	resourceId: 'folder-1',
	protectionMode: 'recursive',
	displayName: 'テストフォルダ',
	verificationStatus: 'verified',
	...overrides,
});

const repositoryLogs = (entries: readonly LogEntry[], event: string) =>
	entries.filter((entry) => entry.event === event);

describe('createProtectedResourceRepository', () => {
	beforeEach(async () => {
		fakeBrowser.reset();
		await fakeBrowser.storage.local.set({ ...DEFAULT_LOCAL_SETTINGS, protectionRevision: 3 });
	});

	afterEach(async () => {
		await db.table('protectedResources').clear();
	});

	describe('register', () => {
		it('保護対象を登録し、保護ルールのリビジョンを進める', async () => {
			const { repository, settingsStore } = setup();
			const result = await repository.register(folderInput());
			expect(result).toEqual({
				status: 'registered',
				revision: 4,
				resource: {
					id: uuid(2001),
					accountId: 'account-1',
					resourceId: 'folder-1',
					resourceType: 'folder',
					protectionMode: 'recursive',
					displayName: 'テストフォルダ',
					createdAt: ISO(T0),
					updatedAt: ISO(T0),
					lastVerifiedAt: ISO(T0),
					verificationStatus: 'verified',
					ancestorIds: [],
					ancestorsComplete: false,
					ancestorsRecordedAt: null,
				},
			});
			expect(await settingsStore.loadProtectionRevision()).toBe(4);
			expect(await repository.get(uuid(2001))).toEqual(
				result.status === 'registered' ? result.resource : undefined,
			);
		});

		it('画面から得た祖先チェーンと完全性を記録日時付きで保存する（要件 10.3）', async () => {
			const { repository } = setup();
			const result = await repository.register(
				folderInput({ ancestors: { ancestorIds: ['parent-1', 'root-1'], complete: true } }),
			);
			expect(result).toMatchObject({
				status: 'registered',
				resource: {
					ancestorIds: ['parent-1', 'root-1'],
					ancestorsComplete: true,
					ancestorsRecordedAt: ISO(T0),
				},
			});
			expect(await repository.get(uuid(2001))).toMatchObject({
				ancestorIds: ['parent-1', 'root-1'],
				ancestorsComplete: true,
				ancestorsRecordedAt: ISO(T0),
			});
		});

		it('祖先チェーンを途中までしか取得できない場合は不完全として保存する', async () => {
			const { repository, sink } = setup();
			await repository.register(
				folderInput({ ancestors: { ancestorIds: ['parent-1'], complete: false } }),
			);
			expect(await repository.get(uuid(2001))).toMatchObject({
				ancestorIds: ['parent-1'],
				ancestorsComplete: false,
				ancestorsRecordedAt: ISO(T0),
			});
			const [started] = repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.register);
			expect(started?.context).toMatchObject({ ancestorCount: 1, ancestorsComplete: false });
		});

		it('保護モード self と recursive をそのまま保持する', async () => {
			const { repository } = setup();
			await repository.register(
				folderInput({ resourceType: 'file', resourceId: 'file-1', protectionMode: 'self' }),
			);
			await repository.register(folderInput({ resourceId: 'folder-2', protectionMode: 'self' }));
			await repository.register(folderInput({ resourceId: 'folder-3' }));
			const modes = (await repository.listByAccount('account-1'))
				.map((r) => [r.resourceId, r.protectionMode])
				.sort();
			expect(modes).toEqual([
				['file-1', 'self'],
				['folder-2', 'self'],
				['folder-3', 'recursive'],
			]);
		});

		it('画面で確認できないリソースは未確認として登録し、最終確認日時を持たない', async () => {
			const { repository } = setup();
			const result = await repository.register(folderInput({ verificationStatus: 'unknown' }));
			expect(result).toMatchObject({
				status: 'registered',
				resource: { verificationStatus: 'unknown', lastVerifiedAt: null },
			});
		});

		it('同じアカウント・種別・リソースIDの重複登録を拒否し、リビジョンを進めない', async () => {
			const { repository, settingsStore } = setup();
			const first = await repository.register(folderInput());
			const second = await repository.register(
				folderInput({ protectionMode: 'self', displayName: '別名' }),
			);
			expect(second).toEqual({
				status: 'duplicate',
				existing: first.status === 'registered' ? first.resource : undefined,
			});
			expect(await repository.listByAccount('account-1')).toHaveLength(1);
			expect(await settingsStore.loadProtectionRevision()).toBe(4);
		});

		it('アカウントまたは種別が異なれば同じリソースIDでも別の保護対象として登録できる', async () => {
			const { repository } = setup();
			await repository.register(folderInput());
			const otherAccount = await repository.register(folderInput({ accountId: 'account-2' }));
			const otherType = await repository.register(
				folderInput({ resourceType: 'drive', resourceId: 'folder-1' }),
			);
			expect(otherAccount.status).toBe('registered');
			expect(otherType.status).toBe('registered');
			expect(await repository.listByAccount('account-1')).toHaveLength(2);
			expect(await repository.listByAccount('account-2')).toHaveLength(1);
		});

		it('一意キーで保護対象を探せる', async () => {
			const { repository } = setup();
			await repository.register(folderInput());
			expect(
				await repository.findByKey({
					accountId: 'account-1',
					resourceType: 'folder',
					resourceId: 'folder-1',
				}),
			).toMatchObject({ id: uuid(2001) });
			expect(
				await repository.findByKey({
					accountId: 'account-1',
					resourceType: 'file',
					resourceId: 'folder-1',
				}),
			).toBeUndefined();
		});

		it('種別と保護モードが合わない入力は保存せず、リビジョンも進めずに失敗を記録する', async () => {
			const { repository, settingsStore, sink } = setup();
			await expect(
				repository.register(folderInput({ resourceType: 'file', protectionMode: 'recursive' })),
			).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
			await expect(repository.register(folderInput({ resourceId: '' }))).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
			expect(await repository.listByAccount('account-1')).toEqual([]);
			expect(await settingsStore.loadProtectionRevision()).toBe(3);
			expect(
				repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.register).map((e) => e.result),
			).toEqual(['FAILURE', 'FAILURE']);
		});

		it('リビジョンを保存できない場合は保護対象を書き込まず reject する', async () => {
			const { repository } = setup(
				createTestKeyValueStorage({ set: () => Promise.reject(new Error('io error')) }),
			);
			await expect(repository.register(folderInput())).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
			expect(await db.table('protectedResources').count()).toBe(0);
		});
	});

	describe('updateProtectionMode', () => {
		it('保護モードを変更し、リビジョンを進める', async () => {
			const { repository, settingsStore, advance } = setup();
			await repository.register(folderInput());
			advance(1000);
			const result = await repository.updateProtectionMode(uuid(2001), 'self');
			expect(result).toMatchObject({
				status: 'updated',
				revision: 5,
				resource: { protectionMode: 'self', createdAt: ISO(T0), updatedAt: ISO(T0 + 1000) },
			});
			expect(await repository.get(uuid(2001))).toMatchObject({ protectionMode: 'self' });
			expect(await settingsStore.loadProtectionRevision()).toBe(5);
		});

		it('存在しない保護対象は not_found を返し、リビジョンを進めない', async () => {
			const { repository, settingsStore } = setup();
			expect(await repository.updateProtectionMode(uuid(9999), 'self')).toEqual({
				status: 'not_found',
			});
			expect(await settingsStore.loadProtectionRevision()).toBe(3);
		});

		it('種別と合わない保護モードへの変更は保存しない', async () => {
			const { repository } = setup();
			await repository.register(
				folderInput({ resourceType: 'file', resourceId: 'file-1', protectionMode: 'self' }),
			);
			await expect(repository.updateProtectionMode(uuid(2001), 'recursive')).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
			expect(await repository.get(uuid(2001))).toMatchObject({ protectionMode: 'self' });
		});
	});

	describe('updateVerification', () => {
		it('アクセスできなくなった保護対象を削除せず unavailable にし、最終確認日時を残す', async () => {
			const { repository, settingsStore, advance } = setup();
			await repository.register(folderInput());
			advance(5000);
			const result = await repository.updateVerification(uuid(2001), 'unavailable');
			expect(result).toMatchObject({
				status: 'updated',
				resource: {
					verificationStatus: 'unavailable',
					lastVerifiedAt: ISO(T0),
					updatedAt: ISO(T0 + 5000),
				},
			});
			expect(await repository.listByAccount('account-1')).toHaveLength(1);
			// 確認状態の更新は保護範囲を変えないため、リビジョンを進めない
			expect(await settingsStore.loadProtectionRevision()).toBe(4);
		});

		it('verified に更新すると最終確認日時を現在時刻にする', async () => {
			const { repository, advance } = setup();
			await repository.register(folderInput({ verificationStatus: 'unknown' }));
			advance(7000);
			expect(await repository.updateVerification(uuid(2001), 'verified')).toMatchObject({
				status: 'updated',
				resource: { verificationStatus: 'verified', lastVerifiedAt: ISO(T0 + 7000) },
			});
			advance(1000);
			expect(await repository.updateVerification(uuid(2001), 'unknown')).toMatchObject({
				resource: { verificationStatus: 'unknown', lastVerifiedAt: ISO(T0 + 7000) },
			});
		});

		it('存在しない保護対象は not_found を返す', async () => {
			const { repository } = setup();
			expect(await repository.updateVerification(uuid(9999), 'verified')).toEqual({
				status: 'not_found',
			});
		});
	});

	describe('remove', () => {
		it('保護対象を解除し、リビジョンを進める', async () => {
			const { repository, settingsStore } = setup();
			await repository.register(folderInput());
			const result = await repository.remove(uuid(2001));
			expect(result).toMatchObject({
				status: 'removed',
				revision: 5,
				resource: { id: uuid(2001) },
			});
			expect(await repository.get(uuid(2001))).toBeUndefined();
			expect(await settingsStore.loadProtectionRevision()).toBe(5);
		});

		it('存在しない保護対象は not_found を返し、リビジョンを進めない', async () => {
			const { repository, settingsStore } = setup();
			expect(await repository.remove(uuid(9999))).toEqual({ status: 'not_found' });
			expect(await settingsStore.loadProtectionRevision()).toBe(3);
		});
	});

	describe('ログ', () => {
		it('追加・変更・解除の開始と成功を記録し、表示名は記録しない', async () => {
			const { repository, sink } = setup();
			await repository.register(folderInput({ displayName: '社外秘の資料' }));
			await repository.updateProtectionMode(uuid(2001), 'self');
			await repository.updateVerification(uuid(2001), 'unavailable');
			await repository.remove(uuid(2001));

			for (const event of Object.values(PROTECTED_RESOURCE_EVENTS)) {
				const logs = repositoryLogs(sink.entries, event);
				expect(logs.map((entry) => entry.result)).toEqual(['STARTED', 'SUCCESS']);
				expect(logs[1]).toMatchObject({
					category: 'CONFIG',
					accountId: 'account-1',
					resourceIds: ['folder-1'],
				});
			}
			expect(repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.register)[1]).toMatchObject({
				context: { revision: 4, protectionMode: 'recursive', resourceType: 'folder' },
			});
			expect(repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.updateMode)[1]).toMatchObject({
				context: { previousProtectionMode: 'recursive', protectionMode: 'self', revision: 5 },
			});
			expect(repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.remove)[1]).toMatchObject({
				context: { revision: 6 },
			});
			expect(JSON.stringify(sink.entries)).not.toContain('社外秘の資料');
		});

		it('重複登録の拒否と対象なしを結果として記録する', async () => {
			const { repository, sink } = setup();
			await repository.register(folderInput());
			await repository.register(folderInput());
			await repository.remove(uuid(9999));

			expect(repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.register).at(-1)).toMatchObject(
				{ level: 'WARN', result: 'SKIPPED' },
			);
			expect(repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.remove).at(-1)).toMatchObject({
				level: 'WARN',
				result: 'FAILURE',
				errorCode: 'RESOURCE_NOT_FOUND',
			});
		});

		it('失敗した場合は失敗理由を記録してから reject する', async () => {
			const { repository, sink } = setup(
				createTestKeyValueStorage({ set: () => Promise.reject(new Error('io error')) }),
			);
			await expect(repository.register(folderInput())).rejects.toThrow();
			expect(repositoryLogs(sink.entries, PROTECTED_RESOURCE_EVENTS.register).at(-1)).toMatchObject(
				{ level: 'ERROR', result: 'FAILURE', errorCode: 'STORAGE_WRITE_FAILED' },
			);
		});
	});
});
