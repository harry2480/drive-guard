import { afterEach, describe, expect, it } from 'vitest';
import {
	createPasswordAuthenticator,
	PASSWORD_AUTH_EVENTS,
} from '@/src/auth/password-authenticator';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { DataStore } from '@/src/storage/data-store';
import { createDataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { createTestDatabase, uuid } from '../helpers/storage-test-setup';

/** テスト用のダミー値。実在のパスワードではない */
const DUMMY_PASSWORD = 'dummy-test-passphrase';
const OTHER_PASSWORD = 'another-dummy-phrase';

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
	let clock = T0;
	const now = () => clock;
	const sink = new InMemoryLogSink();
	const logger = createLogger({ module: 'auth', sink, extensionVersion: '0.0.0', now, generateId });
	const baseStore = createDataStore({ db, storageLog: createStorageLog(logger) });
	const dataStore = options.dataStore?.(baseStore) ?? baseStore;
	let saltSeed = 0;
	const authenticator = createPasswordAuthenticator({
		dataStore,
		logger,
		now,
		generateId,
		randomBytes: (length) => {
			saltSeed += 1;
			return Uint8Array.from({ length }, (_, index) => (saltSeed + index) & 0xff);
		},
	});
	return {
		db,
		sink,
		authenticator,
		baseStore,
		advance: (ms: number) => {
			clock += ms;
		},
		authEntries: () => sink.entries.filter((entry) => entry.category === 'AUTH'),
	};
};

describe('createPasswordAuthenticator', () => {
	describe('register', () => {
		it('パスワードを Argon2id でハッシュ化し、パラメータとともに保存する', async () => {
			const { authenticator, db } = setup();
			const result = await authenticator.register(DUMMY_PASSWORD);
			expect(result).toEqual({ status: 'REGISTERED', credentialId: expect.any(String) });

			const stored: unknown[] = await db.table('authCredentials').toArray();
			expect(stored).toHaveLength(1);
			expect(stored[0]).toMatchObject({
				type: 'password',
				credentialId: null,
				publicKey: null,
				rpId: null,
				passwordHash: expect.any(String),
				hashParameters: {
					algorithm: 'argon2id',
					memoryKiB: 19 * 1024,
					iterations: 2,
					parallelism: 1,
					salt: expect.any(String),
				},
				createdAt: '2026-01-01T00:00:00.000Z',
				lastUsedAt: null,
			});
		});

		it('平文を保存しない', async () => {
			const { authenticator, db } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			const stored: unknown[] = await db.table('authCredentials').toArray();
			expect(JSON.stringify(stored)).not.toContain(DUMMY_PASSWORD);
		});

		it('12 文字未満・128 文字超・文字列以外は保存せず理由を返す', async () => {
			const { authenticator, db } = setup();
			await expect(authenticator.register('short-pass')).resolves.toEqual({
				status: 'REJECTED',
				reason: 'TOO_SHORT',
			});
			await expect(authenticator.register('a'.repeat(129))).resolves.toEqual({
				status: 'REJECTED',
				reason: 'TOO_LONG',
			});
			await expect(authenticator.register(null)).resolves.toEqual({
				status: 'REJECTED',
				reason: 'INVALID_INPUT',
			});
			expect(await db.table('authCredentials').count()).toBe(0);
		});

		it('登録済みの場合は上書きしない', async () => {
			const { authenticator, db } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			await expect(authenticator.register(OTHER_PASSWORD)).resolves.toEqual({
				status: 'REJECTED',
				reason: 'ALREADY_REGISTERED',
			});
			expect(await db.table('authCredentials').count()).toBe(1);
			await expect(authenticator.verify(DUMMY_PASSWORD)).resolves.toMatchObject({
				status: 'SUCCESS',
			});
		});

		it('保存に失敗した場合は reject し、失敗をログに記録する', async () => {
			const { authenticator, authEntries } = setup({
				dataStore: (store) => ({
					...store,
					transaction: () => Promise.reject(new AppError('STORAGE_WRITE_FAILED', 'injected')),
				}),
			});
			await expect(authenticator.register(DUMMY_PASSWORD)).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
			expect(authEntries().at(-1)).toMatchObject({
				event: PASSWORD_AUTH_EVENTS.register,
				result: 'FAILURE',
				errorCode: 'STORAGE_WRITE_FAILED',
			});
		});
	});

	describe('verify', () => {
		it('登録したパスワードで認証に成功し、最終利用日時を更新する', async () => {
			const { authenticator, db, advance } = setup();
			const registered = await authenticator.register(DUMMY_PASSWORD);
			advance(60_000);
			const result = await authenticator.verify(DUMMY_PASSWORD);
			expect(result).toEqual({
				status: 'SUCCESS',
				credentialId: registered.status === 'REGISTERED' ? registered.credentialId : '',
			});
			const [stored] = (await db.table('authCredentials').toArray()) as { lastUsedAt: string }[];
			expect(stored?.lastUsedAt).toBe('2026-01-01T00:01:00.000Z');
		});

		it('表記ゆれ（NFC/NFD）があっても同じパスワードとして扱う', async () => {
			const { authenticator } = setup();
			await authenticator.register('が'.repeat(12));
			await expect(authenticator.verify('か\u3099'.repeat(12))).resolves.toMatchObject({
				status: 'SUCCESS',
			});
		});

		it('異なるパスワードでは失敗し、最終利用日時を更新しない', async () => {
			const { authenticator, db } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			await expect(authenticator.verify(OTHER_PASSWORD)).resolves.toEqual({
				status: 'FAILURE',
				reason: 'MISMATCH',
			});
			const [stored] = (await db.table('authCredentials').toArray()) as {
				lastUsedAt: string | null;
			}[];
			expect(stored?.lastUsedAt).toBeNull();
		});

		it('未登録の場合は失敗する', async () => {
			const { authenticator } = setup();
			await expect(authenticator.verify(DUMMY_PASSWORD)).resolves.toEqual({
				status: 'FAILURE',
				reason: 'NOT_REGISTERED',
			});
		});

		it('条件を満たさない入力は照合せずに失敗する', async () => {
			const { authenticator } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			await expect(authenticator.verify('')).resolves.toEqual({
				status: 'FAILURE',
				reason: 'TOO_SHORT',
			});
			await expect(authenticator.verify({ password: DUMMY_PASSWORD })).resolves.toEqual({
				status: 'FAILURE',
				reason: 'INVALID_INPUT',
			});
		});

		it('保存データが改ざん・破損している場合は成功扱いにせず reject する', async () => {
			const { authenticator, db } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			const [stored] = (await db.table('authCredentials').toArray()) as Record<string, unknown>[];
			await db.table('authCredentials').put({
				...stored,
				hashParameters: { algorithm: 'argon2id', memoryKiB: 8 },
			});
			await expect(authenticator.verify(DUMMY_PASSWORD)).rejects.toMatchObject({
				code: 'AUTH_VERIFICATION_FAILED',
			});
		});

		it('パスワードの認証情報が複数ある場合は reject する', async () => {
			const { authenticator, db } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			const [stored] = (await db.table('authCredentials').toArray()) as Record<string, unknown>[];
			await db.table('authCredentials').put({ ...stored, id: uuid(999) });
			await expect(authenticator.verify(DUMMY_PASSWORD)).rejects.toMatchObject({
				code: 'AUTH_VERIFICATION_FAILED',
			});
		});

		it('読み込みに失敗した場合は reject する（Fail Closed）', async () => {
			const { authenticator, authEntries } = setup({
				dataStore: (store) => ({
					...store,
					getByIndex: () => Promise.reject(new AppError('STORAGE_READ_FAILED', 'injected')),
				}),
			});
			await expect(authenticator.verify(DUMMY_PASSWORD)).rejects.toMatchObject({
				code: 'STORAGE_READ_FAILED',
			});
			expect(authEntries().at(-1)).toMatchObject({
				event: PASSWORD_AUTH_EVENTS.verify,
				result: 'FAILURE',
				level: 'ERROR',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});

		it('最終利用日時の保存に失敗した場合は成功にしない', async () => {
			const { authenticator } = setup({
				dataStore: (store) => ({
					...store,
					put: () => Promise.reject(new AppError('STORAGE_WRITE_FAILED', 'injected')),
				}),
			});
			await authenticator.register(DUMMY_PASSWORD);
			await expect(authenticator.verify(DUMMY_PASSWORD)).rejects.toMatchObject({
				code: 'STORAGE_WRITE_FAILED',
			});
		});
	});

	describe('ログ', () => {
		it('登録・認証の開始・成功・失敗を記録する', async () => {
			const { authenticator, authEntries } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			await authenticator.verify(DUMMY_PASSWORD);
			await authenticator.verify(OTHER_PASSWORD);

			expect(authEntries().map(({ event, result }) => ({ event, result }))).toEqual([
				{ event: PASSWORD_AUTH_EVENTS.register, result: 'STARTED' },
				{ event: PASSWORD_AUTH_EVENTS.register, result: 'SUCCESS' },
				{ event: PASSWORD_AUTH_EVENTS.verify, result: 'STARTED' },
				{ event: PASSWORD_AUTH_EVENTS.verify, result: 'SUCCESS' },
				{ event: PASSWORD_AUTH_EVENTS.verify, result: 'STARTED' },
				{ event: PASSWORD_AUTH_EVENTS.verify, result: 'FAILURE' },
			]);
			expect(authEntries().at(-1)).toMatchObject({
				errorCode: 'AUTH_FAILED',
				context: { method: 'password', reason: 'MISMATCH' },
			});
		});

		it('パスワード・ハッシュ・ソルトをログに含めない', async () => {
			const { authenticator, sink, db } = setup();
			await authenticator.register(DUMMY_PASSWORD);
			await authenticator.verify(DUMMY_PASSWORD);
			await authenticator.verify(OTHER_PASSWORD);
			await authenticator.verify('short');

			const [stored] = (await db.table('authCredentials').toArray()) as {
				passwordHash: string;
				hashParameters: { salt: string };
			}[];
			const serialized = JSON.stringify(sink.entries);
			for (const secret of [
				DUMMY_PASSWORD,
				OTHER_PASSWORD,
				'short',
				stored?.passwordHash ?? 'missing',
				stored?.hashParameters.salt ?? 'missing',
			]) {
				expect(serialized).not.toContain(secret);
			}
		});

		it('呼び出し元の Trace を引き継ぐ', async () => {
			const { authenticator, authEntries, sink } = setup();
			const trace = { traceId: uuid(500), spanId: uuid(501), parentSpanId: null };
			await authenticator.verify(DUMMY_PASSWORD, trace);
			expect(sink.entries.length).toBeGreaterThan(0);
			expect(authEntries()[0]).toMatchObject({ traceId: uuid(500), parentSpanId: uuid(501) });
		});
	});
});
