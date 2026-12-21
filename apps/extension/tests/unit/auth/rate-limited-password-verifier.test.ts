import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthFailureTracker } from '@/src/auth/auth-failure-tracker';
import type { PasswordVerifyResult } from '@/src/auth/password-authenticator';
import { createRateLimitedPasswordVerifier } from '@/src/auth/rate-limited-password-verifier';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createDataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { createTestDatabase, uuid } from '../helpers/storage-test-setup';

/** テスト用のダミー値。実在のパスワードではない */
const DUMMY_PASSWORD = 'dummy-test-passphrase';
const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const SECOND = 1000;

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

const SUCCESS: PasswordVerifyResult = { status: 'SUCCESS', credentialId: uuid(1) };
const MISMATCH: PasswordVerifyResult = { status: 'FAILURE', reason: 'MISMATCH' };

const setup = () => {
	const db = createTestDatabase();
	opened.push(db);
	let clock = T0;
	const now = () => clock;
	let idCount = 0;
	const logger = createLogger({
		module: 'auth',
		sink: new InMemoryLogSink(),
		extensionVersion: '0.0.0',
		now,
		generateId: () => uuid(++idCount),
	});
	const dataStore = createDataStore({ db, storageLog: createStorageLog(logger) });
	const tracker = createAuthFailureTracker({ dataStore, logger, now });
	const verifyPassword = vi.fn<(password: unknown) => Promise<PasswordVerifyResult>>();
	const verifier = createRateLimitedPasswordVerifier({
		authenticator: { verify: verifyPassword },
		tracker,
	});
	return {
		verifier,
		tracker,
		verifyPassword,
		advance: (ms: number) => {
			clock += ms;
		},
	};
};

describe('createRateLimitedPasswordVerifier', () => {
	it('5回連続で失敗すると、待機時間中はパスワードを照合せずに AUTH_RATE_LIMITED を返す', async () => {
		const { verifier, verifyPassword, advance } = setup();
		verifyPassword.mockResolvedValue(MISMATCH);
		for (let i = 0; i < 5; i += 1) {
			expect(await verifier.verify(DUMMY_PASSWORD)).toEqual(MISMATCH);
		}
		expect(verifyPassword).toHaveBeenCalledTimes(5);

		advance(10 * SECOND);
		expect(await verifier.verify(DUMMY_PASSWORD)).toEqual({
			status: 'RATE_LIMITED',
			errorCode: 'AUTH_RATE_LIMITED',
			lockedUntil: '2026-01-01T00:00:30.000Z',
			retryAfterMs: 20 * SECOND,
		});
		// 待機中は照合しない（正しいパスワードでも受け付けない）
		verifyPassword.mockResolvedValue(SUCCESS);
		expect(await verifier.verify(DUMMY_PASSWORD)).toMatchObject({ status: 'RATE_LIMITED' });
		expect(verifyPassword).toHaveBeenCalledTimes(5);

		advance(20 * SECOND);
		expect(await verifier.verify(DUMMY_PASSWORD)).toEqual(SUCCESS);
	});

	it('待機明けの失敗では次の段階の待機時間を適用する', async () => {
		const { verifier, verifyPassword, advance } = setup();
		verifyPassword.mockResolvedValue(MISMATCH);
		for (let i = 0; i < 5; i += 1) await verifier.verify(DUMMY_PASSWORD);
		advance(30 * SECOND);
		expect(await verifier.verify(DUMMY_PASSWORD)).toEqual(MISMATCH);
		expect(await verifier.verify(DUMMY_PASSWORD)).toMatchObject({
			status: 'RATE_LIMITED',
			retryAfterMs: 60 * SECOND,
		});
	});

	it('認証成功で連続失敗回数をリセットする', async () => {
		const { verifier, tracker, verifyPassword } = setup();
		verifyPassword.mockResolvedValue(MISMATCH);
		for (let i = 0; i < 4; i += 1) await verifier.verify(DUMMY_PASSWORD);
		verifyPassword.mockResolvedValueOnce(SUCCESS);
		expect(await verifier.verify(DUMMY_PASSWORD)).toEqual(SUCCESS);
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 0 });

		// リセット後の4回の失敗では待機しない
		for (let i = 0; i < 4; i += 1) await verifier.verify(DUMMY_PASSWORD);
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 4 });
	});

	it('入力が条件を満たさない失敗も連続失敗として数える', async () => {
		const { verifier, tracker, verifyPassword } = setup();
		verifyPassword.mockResolvedValue({ status: 'FAILURE', reason: 'TOO_SHORT' });
		await verifier.verify('short');
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 1 });
	});

	it('パスワード未登録は推測の試行ではないため数えない', async () => {
		const { verifier, tracker, verifyPassword } = setup();
		verifyPassword.mockResolvedValue({ status: 'FAILURE', reason: 'NOT_REGISTERED' });
		expect(await verifier.verify(DUMMY_PASSWORD)).toEqual({
			status: 'FAILURE',
			reason: 'NOT_REGISTERED',
		});
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 0 });
	});

	it('照合が reject した場合はそのまま reject し、成功扱いにしない', async () => {
		const { verifier, tracker, verifyPassword } = setup();
		const error = new Error('broken');
		verifyPassword.mockRejectedValue(error);
		await expect(verifier.verify(DUMMY_PASSWORD)).rejects.toBe(error);
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 0 });
	});
});
