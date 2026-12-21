import { afterEach, describe, expect, it } from 'vitest';
import { createPasswordAuthenticator } from '@/src/auth/password-authenticator';
import { createPasswordReplacer, PASSWORD_REPLACE_EVENT } from '@/src/auth/password-replacement';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createDataStore, type DataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { createTestDatabase, uuid } from '../helpers/storage-test-setup';

/** テスト用のダミー値。実在のパスワードではない */
const OLD_PASSWORD = 'dummy-old-passphrase';
const NEW_PASSWORD = 'dummy-new-passphrase';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

const setup = (options: { dataStore?: (store: DataStore) => DataStore } = {}) => {
	const db = createTestDatabase();
	opened.push(db);
	let idCount = 0;
	const generateId = () => uuid(++idCount);
	const now = () => T0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({ module: 'auth', sink, extensionVersion: '0.0.0', now, generateId });
	const baseStore = createDataStore({ db, storageLog: createStorageLog(logger) });
	const dataStore = options.dataStore?.(baseStore) ?? baseStore;
	let seed = 0;
	const randomBytes = (length: number) => {
		seed += 1;
		return Uint8Array.from({ length }, (_, index) => (seed * 31 + index) & 0xff);
	};
	const deps = { dataStore, logger, now, generateId, randomBytes };
	return {
		db,
		sink,
		authenticator: createPasswordAuthenticator({ ...deps, dataStore: baseStore }),
		replacer: createPasswordReplacer(deps),
		replaceEntries: () => sink.entries.filter((entry) => entry.event === PASSWORD_REPLACE_EVENT),
	};
};

describe('createPasswordReplacer', () => {
	it('登録済みのパスワードを新しいパスワードに置き換え、古いパスワードでは認証できなくする', async () => {
		const { authenticator, replacer, db } = setup();
		await authenticator.register(OLD_PASSWORD);

		const result = await replacer.replace(NEW_PASSWORD);

		expect(result).toEqual({ status: 'REPLACED', credentialId: expect.any(String) });
		const stored: unknown[] = await db.table('authCredentials').toArray();
		expect(stored).toHaveLength(1);
		expect(await authenticator.verify(OLD_PASSWORD)).toMatchObject({ reason: 'MISMATCH' });
		expect(await authenticator.verify(NEW_PASSWORD)).toMatchObject({ status: 'SUCCESS' });
	});

	it('未登録の場合も新しいパスワードを登録する', async () => {
		const { authenticator, replacer } = setup();
		expect(await replacer.replace(NEW_PASSWORD)).toMatchObject({ status: 'REPLACED' });
		expect(await authenticator.verify(NEW_PASSWORD)).toMatchObject({ status: 'SUCCESS' });
	});

	it('条件を満たさないパスワードは保存せず、既存のパスワードを残す', async () => {
		const { authenticator, replacer } = setup();
		await authenticator.register(OLD_PASSWORD);

		expect(await replacer.replace('short')).toEqual({ status: 'REJECTED', reason: 'TOO_SHORT' });
		expect(await replacer.replace(123)).toEqual({ status: 'REJECTED', reason: 'INVALID_INPUT' });
		expect(await authenticator.verify(OLD_PASSWORD)).toMatchObject({ status: 'SUCCESS' });
	});

	it('平文のパスワードを保存・記録しない', async () => {
		const { replacer, db, sink } = setup();
		await replacer.replace(NEW_PASSWORD);
		expect(JSON.stringify(await db.table('authCredentials').toArray())).not.toContain(NEW_PASSWORD);
		expect(JSON.stringify(sink.entries)).not.toContain(NEW_PASSWORD);
	});

	it('保存に失敗した場合は記録してから reject し、既存のパスワードを残す', async () => {
		const { authenticator, replacer, replaceEntries } = setup({
			dataStore: (store) => ({
				...store,
				transaction: () => Promise.reject(new AppError('STORAGE_WRITE_FAILED', 'disk full')),
			}),
		});
		await authenticator.register(OLD_PASSWORD);

		await expect(replacer.replace(NEW_PASSWORD)).rejects.toMatchObject({
			code: 'STORAGE_WRITE_FAILED',
		});
		expect(replaceEntries().at(-1)).toMatchObject({
			result: 'FAILURE',
			errorCode: 'STORAGE_WRITE_FAILED',
		});
		expect(await authenticator.verify(OLD_PASSWORD)).toMatchObject({ status: 'SUCCESS' });
	});
});
