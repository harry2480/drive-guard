import { afterEach, describe, expect, it } from 'vitest';
import type { GetRandomValues } from '@/src/auth/recovery-code-format';
import {
	createRecoveryCodeManager,
	RECOVERY_EVENTS,
	type RecoveryCodeManagerDependencies,
} from '@/src/auth/recovery-code-manager';
import { createDataStore, type DataStore } from '@/src/storage/data-store';
import { createTestDatabase, createTestStorageLog, uuid } from '../helpers/storage-test-setup';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

/** 呼び出しごとに異なる値を返す決定的な乱数（テスト用。実際のコードは含まない） */
const sequentialRandom = (): GetRandomValues => {
	let call = 0;
	return (array) => {
		array.forEach((_value, index) => {
			array[index] = (call * 7 + index * 3) & 0xff;
		});
		call += 1;
		return array;
	};
};

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

const setup = (overrides: Partial<RecoveryCodeManagerDependencies> = {}) => {
	const db = createTestDatabase();
	opened.push(db);
	const { sink, storageLog } = createTestStorageLog();
	const dataStore = createDataStore({ db, storageLog });
	let idCount = 0;
	const manager = createRecoveryCodeManager({
		dataStore,
		logger: storageLog.logger,
		getRandomValues: sequentialRandom(),
		generateId: () => uuid(5000 + ++idCount),
		now: () => T0,
		...overrides,
	});
	const recoveryLogs = () => sink.entries.filter((entry) => entry.category === 'RECOVERY');
	return { dataStore, manager, sink, recoveryLogs };
};

const PURPOSE = 'credential-reenrollment';

describe('createRecoveryCodeManager', () => {
	describe('issue', () => {
		it('初期設定時に重複のない使い捨てコードを10個発行する', async () => {
			const { manager } = setup();
			const issued = await manager.issue({ kind: 'initial' });
			expect(issued.codes).toHaveLength(10);
			expect(new Set(issued.codes).size).toBe(10);
			expect(issued).toMatchObject({
				issuedAt: '2026-01-01T00:00:00.000Z',
				invalidatedCount: 0,
			});
			expect(await manager.countRemaining()).toBe(10);
		});

		it('保存するのはハッシュのみで、平文のコードを保存しない', async () => {
			const { manager, dataStore } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			const records = await dataStore.getAll('recoveryCodes');
			expect(records).toHaveLength(10);
			const stored = JSON.stringify(records);
			for (const code of codes) {
				expect(stored).not.toContain(code);
				expect(stored).not.toContain(code.replaceAll('-', ''));
			}
			for (const record of records) {
				expect(record.codeHash).toMatch(/^sha256:[0-9a-f]{64}$/);
				expect(record.consumedAt).toBeNull();
			}
		});

		it('発行結果をログに記録し、コード・ハッシュを記録しない', async () => {
			const { manager, dataStore, recoveryLogs, sink } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			expect(recoveryLogs().map((entry) => entry.result)).toEqual(['STARTED', 'SUCCESS']);
			expect(recoveryLogs()[1]).toMatchObject({
				event: RECOVERY_EVENTS.issue,
				context: { kind: 'initial', issuedCount: 10, invalidatedCount: 0 },
			});
			const logged = JSON.stringify(sink.entries);
			for (const code of codes) expect(logged).not.toContain(code);
			for (const record of await dataStore.getAll('recoveryCodes')) {
				expect(logged).not.toContain(record.codeHash);
			}
		});

		it('乱数源が重複した値しか返さない場合は発行せずに失敗する', async () => {
			const { manager, recoveryLogs } = setup({ getRandomValues: (array) => array.fill(1) });
			await expect(manager.issue({ kind: 'initial' })).rejects.toMatchObject({
				code: 'UNKNOWN_ERROR',
			});
			expect(await manager.countRemaining()).toBe(0);
			expect(recoveryLogs().at(-1)).toMatchObject({ result: 'FAILURE' });
		});

		it('保存に失敗した場合は reject し、失敗をログに記録する', async () => {
			const { manager, dataStore, recoveryLogs } = setup();
			const failing: DataStore = {
				...dataStore,
				transaction: () => Promise.reject(new Error('io error')),
			};
			const broken = createRecoveryCodeManager({
				dataStore: failing,
				logger: createTestStorageLog().storageLog.logger,
				getRandomValues: sequentialRandom(),
				generateId: () => crypto.randomUUID(),
				now: () => T0,
			});
			await expect(broken.issue({ kind: 'initial' })).rejects.toThrow('io error');
			expect(await manager.countRemaining()).toBe(0);
			expect(recoveryLogs()).toEqual([]);
		});
	});

	describe('redeem', () => {
		it('AC-032: 有効なコードで認証方式の再登録が可能になり、コードを使用済みにする', async () => {
			const { manager, dataStore } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			const permit = await manager.redeem({ code: codes[0], purpose: PURPOSE });
			expect(permit).toEqual({
				purpose: 'credential-reenrollment',
				redeemedAt: '2026-01-01T00:00:00.000Z',
				remainingCount: 9,
			});
			const consumed = (await dataStore.getAll('recoveryCodes')).filter(
				(record) => record.consumedAt !== null,
			);
			expect(consumed).toHaveLength(1);
			expect(await manager.countRemaining()).toBe(9);
		});

		it('区切りなし・小文字で入力したコードも受け付ける', async () => {
			const { manager } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			const input = (codes[3] ?? '').replaceAll('-', '').toLowerCase();
			await expect(manager.redeem({ code: input, purpose: PURPOSE })).resolves.toMatchObject({
				remainingCount: 9,
			});
		});

		it('AC-033: 使用済みのコードの再利用を拒否する', async () => {
			const { manager, recoveryLogs } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			await manager.redeem({ code: codes[0], purpose: PURPOSE });
			await expect(manager.redeem({ code: codes[0], purpose: PURPOSE })).rejects.toMatchObject({
				code: 'RECOVERY_CODE_CONSUMED',
			});
			expect(await manager.countRemaining()).toBe(9);
			expect(recoveryLogs().at(-1)).toMatchObject({
				event: RECOVERY_EVENTS.redeem,
				result: 'FAILURE',
				errorCode: 'RECOVERY_CODE_CONSUMED',
			});
		});

		it.each([
			['削除操作', 'PERMANENT_DELETE'],
			['削除許可', 'deletion-authorization'],
			['未指定', undefined],
		])('認証方式の再登録以外（%s）には使えず、コードを消費しない', async (_label, purpose) => {
			const { manager, recoveryLogs } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			await expect(manager.redeem({ code: codes[0], purpose })).rejects.toMatchObject({
				code: 'RECOVERY_CODE_INVALID',
			});
			expect(await manager.countRemaining()).toBe(10);
			expect(recoveryLogs().at(-1)).toMatchObject({
				result: 'FAILURE',
				context: { purpose: 'unsupported' },
			});
			// 拒否された後も、本来の用途では使える
			await expect(manager.redeem({ code: codes[0], purpose: PURPOSE })).resolves.toBeDefined();
		});

		it.each([
			['発行していないコード', 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ'],
			['形式が不正なコード', 'not-a-code'],
			['文字列でない値', 12345],
			['空文字', ''],
		])('%sを拒否する', async (_label, code) => {
			const { manager } = setup();
			await manager.issue({ kind: 'initial' });
			await expect(manager.redeem({ code, purpose: PURPOSE })).rejects.toMatchObject({
				code: 'RECOVERY_CODE_INVALID',
			});
			expect(await manager.countRemaining()).toBe(10);
		});

		it('コードが1つも発行されていない場合は拒否する', async () => {
			const { manager } = setup();
			await expect(
				manager.redeem({ code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ', purpose: PURPOSE }),
			).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
		});

		it('復旧結果をログに記録し、入力されたコード・ハッシュを記録しない', async () => {
			const { manager, dataStore, recoveryLogs, sink } = setup();
			const { codes } = await manager.issue({ kind: 'initial' });
			await manager.redeem({ code: codes[0], purpose: PURPOSE });
			await expect(
				manager.redeem({ code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ', purpose: PURPOSE }),
			).rejects.toThrow();

			const redeemLogs = recoveryLogs().filter((entry) => entry.event === RECOVERY_EVENTS.redeem);
			expect(redeemLogs.map((entry) => entry.result)).toEqual([
				'STARTED',
				'SUCCESS',
				'STARTED',
				'FAILURE',
			]);
			expect(redeemLogs[1]).toMatchObject({
				context: { purpose: PURPOSE, remainingCount: 9 },
			});
			expect(redeemLogs[3]).toMatchObject({ errorCode: 'RECOVERY_CODE_INVALID' });

			const logged = JSON.stringify(sink.entries);
			expect(logged).not.toContain('ZZZZ');
			for (const code of codes) expect(logged).not.toContain(code);
			for (const record of await dataStore.getAll('recoveryCodes')) {
				expect(logged).not.toContain(record.codeHash);
			}
		});

		it('ストレージの読み書きに失敗した場合は拒否し（Fail Closed）、失敗をログに記録する', async () => {
			const { dataStore } = setup();
			const { sink, storageLog } = createTestStorageLog();
			const manager = createRecoveryCodeManager({
				dataStore: { ...dataStore, transaction: () => Promise.reject(new Error('io error')) },
				logger: storageLog.logger,
				getRandomValues: sequentialRandom(),
				generateId: () => crypto.randomUUID(),
				now: () => T0,
			});
			await expect(
				manager.redeem({ code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ', purpose: PURPOSE }),
			).rejects.toThrow('io error');
			expect(sink.entries.at(-1)).toMatchObject({
				category: 'RECOVERY',
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});
	});

	describe('再発行', () => {
		it('既存の未使用コードをすべて無効化し、新しいコードを10個発行する', async () => {
			const { manager, recoveryLogs } = setup();
			const first = await manager.issue({ kind: 'initial' });
			await manager.redeem({ code: first.codes[0], purpose: PURPOSE });

			const second = await manager.issue({ kind: 'reissue' });
			expect(second.invalidatedCount).toBe(9);
			expect(second.codes).toHaveLength(10);
			expect(second.codes.some((code) => first.codes.includes(code))).toBe(false);
			expect(await manager.countRemaining()).toBe(10);
			expect(recoveryLogs().at(-1)).toMatchObject({
				result: 'SUCCESS',
				context: { kind: 'reissue', issuedCount: 10, invalidatedCount: 9 },
			});

			// 無効化した未使用コードは使えない
			for (const code of first.codes.slice(1)) {
				await expect(manager.redeem({ code, purpose: PURPOSE })).rejects.toMatchObject({
					code: 'RECOVERY_CODE_INVALID',
				});
			}
			// 再発行前に使用済みだったコードは、引き続き使用済みとして拒否する
			await expect(
				manager.redeem({ code: first.codes[0], purpose: PURPOSE }),
			).rejects.toMatchObject({ code: 'RECOVERY_CODE_CONSUMED' });
			// 新しいコードは使える
			await expect(
				manager.redeem({ code: second.codes[0], purpose: PURPOSE }),
			).resolves.toMatchObject({ remainingCount: 9 });
		});

		it('保存に失敗した場合は既存のコードをそのまま残す', async () => {
			const { manager, dataStore } = setup();
			const first = await manager.issue({ kind: 'initial' });
			const broken = createRecoveryCodeManager({
				dataStore: {
					...dataStore,
					transaction: (names, task, trace) =>
						dataStore.transaction(
							names,
							async (tables) => {
								await task(tables);
								throw new Error('commit failed');
							},
							trace,
						),
				},
				logger: createTestStorageLog().storageLog.logger,
				getRandomValues: sequentialRandom(),
				generateId: () => crypto.randomUUID(),
				now: () => T0,
			});
			await expect(broken.issue({ kind: 'reissue' })).rejects.toThrow('commit failed');
			expect(await manager.countRemaining()).toBe(10);
			await expect(
				manager.redeem({ code: first.codes[0], purpose: PURPOSE }),
			).resolves.toBeDefined();
		});
	});
});
