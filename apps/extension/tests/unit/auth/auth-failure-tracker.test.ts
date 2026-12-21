import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_FAILURE_EVENTS, createAuthFailureTracker } from '@/src/auth/auth-failure-tracker';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createDataStore, type DataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { createTestDatabase, uuid } from '../helpers/storage-test-setup';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const SECOND = 1000;

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

/** 時刻を注入したトラッカーを作る。indexedDB を共有するとブラウザ再起動を再現できる */
const setup = (
	options: {
		indexedDB?: IDBFactory;
		start?: number;
		dataStore?: (store: DataStore) => DataStore;
	} = {},
) => {
	const indexedDB = options.indexedDB ?? new IDBFactory();
	const db = createTestDatabase({ indexedDB });
	opened.push(db);
	let clock = options.start ?? T0;
	const now = () => clock;
	let idCount = 0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'auth',
		sink,
		extensionVersion: '0.0.0',
		now,
		generateId: () => uuid(++idCount),
	});
	const baseStore = createDataStore({ db, storageLog: createStorageLog(logger) });
	const dataStore = options.dataStore?.(baseStore) ?? baseStore;
	const tracker = createAuthFailureTracker({ dataStore, logger, now });
	return {
		db,
		indexedDB,
		tracker,
		sink,
		baseStore,
		advance: (ms: number) => {
			clock += ms;
		},
		setClock: (ms: number) => {
			clock = ms;
		},
		authEntries: () => sink.entries.filter((entry) => entry.category === 'AUTH'),
	};
};

const failTimes = async (tracker: ReturnType<typeof setup>['tracker'], count: number) => {
	let last;
	for (let i = 0; i < count; i += 1) {
		last = await tracker.recordFailure();
	}
	return last;
};

describe('createAuthFailureTracker', () => {
	it('失敗の記録がなければ認証を許可する', async () => {
		const { tracker } = setup();
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 0 });
	});

	it('1〜4回の連続失敗では待機時間を適用しない', async () => {
		const { tracker } = setup();
		const status = await failTimes(tracker, 4);
		expect(status).toEqual({ status: 'ALLOWED', consecutiveFailures: 4 });
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 4 });
	});

	it.each([
		[5, 30],
		[6, 60],
		[7, 120],
		[8, 240],
		[9, 300],
		[12, 300],
	])('連続失敗 %i 回で %i 秒の待機時間を適用する（AC-031）', async (failures, seconds) => {
		const { tracker, advance } = setup();
		// 待機中の試行は呼び出し側で止めるため、ここでは待機明けごとに失敗を記録する
		let status;
		for (let i = 0; i < failures; i += 1) {
			status = await tracker.recordFailure();
			if (i < failures - 1) advance(300 * SECOND);
		}
		expect(status).toEqual({
			status: 'RATE_LIMITED',
			errorCode: 'AUTH_RATE_LIMITED',
			consecutiveFailures: failures,
			lockedUntil: expect.any(String),
			retryAfterMs: seconds * SECOND,
		});

		advance(seconds * SECOND - 1);
		expect(await tracker.check()).toMatchObject({
			status: 'RATE_LIMITED',
			errorCode: 'AUTH_RATE_LIMITED',
			retryAfterMs: 1,
		});
		advance(1);
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: failures });
	});

	it('待機中は AUTH_RATE_LIMITED を返し、待機の終了時刻を示す', async () => {
		const { tracker, advance } = setup();
		await failTimes(tracker, 5);
		advance(10 * SECOND);
		expect(await tracker.check()).toEqual({
			status: 'RATE_LIMITED',
			errorCode: 'AUTH_RATE_LIMITED',
			consecutiveFailures: 5,
			lockedUntil: '2026-01-01T00:00:30.000Z',
			retryAfterMs: 20 * SECOND,
		});
	});

	it('認証成功で連続失敗回数と待機状態をリセットする', async () => {
		const { tracker, advance } = setup();
		await failTimes(tracker, 5);
		advance(30 * SECOND);
		await tracker.recordSuccess();
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 0 });

		// リセット後は再び1回目から数える
		expect(await failTimes(tracker, 4)).toEqual({ status: 'ALLOWED', consecutiveFailures: 4 });
	});

	it('失敗回数と待機状態を永続化し、ブラウザ再起動後も待機が解除されない', async () => {
		const first = setup();
		await failTimes(first.tracker, 6);
		first.db.close();

		const restarted = setup({ indexedDB: first.indexedDB, start: T0 + 10 * SECOND });
		expect(await restarted.tracker.check()).toMatchObject({
			status: 'RATE_LIMITED',
			consecutiveFailures: 6,
			retryAfterMs: 50 * SECOND,
		});

		// 再起動後も連続失敗回数を引き継ぐ
		restarted.advance(50 * SECOND);
		expect(await restarted.tracker.recordFailure()).toMatchObject({
			status: 'RATE_LIMITED',
			consecutiveFailures: 7,
			retryAfterMs: 120 * SECOND,
		});
	});

	it('端末の時刻が最後の失敗より前に戻った場合は、待機を現在時刻から数え直す', async () => {
		const { tracker, setClock, advance } = setup();
		await failTimes(tracker, 5);

		setClock(T0 - 3600 * SECOND);
		expect(await tracker.check()).toMatchObject({
			status: 'RATE_LIMITED',
			retryAfterMs: 30 * SECOND,
		});
		advance(29 * SECOND);
		expect(await tracker.check()).toMatchObject({ status: 'RATE_LIMITED', retryAfterMs: SECOND });
		advance(SECOND);
		expect(await tracker.check()).toEqual({ status: 'ALLOWED', consecutiveFailures: 5 });
	});

	it('同時に失敗を記録しても回数を取りこぼさない', async () => {
		const { tracker } = setup();
		await Promise.all(Array.from({ length: 5 }, () => tracker.recordFailure()));
		expect(await tracker.check()).toMatchObject({
			status: 'RATE_LIMITED',
			consecutiveFailures: 5,
		});
	});

	describe('ログ', () => {
		it('連続失敗と待機時間の適用を記録する', async () => {
			const { tracker, authEntries } = setup();
			await failTimes(tracker, 5);
			const entries = authEntries();
			expect(
				entries.filter((e) => e.event === AUTH_FAILURE_EVENTS.consecutiveFailure),
			).toHaveLength(5);
			expect(entries.at(-2)).toMatchObject({
				event: AUTH_FAILURE_EVENTS.consecutiveFailure,
				level: 'WARN',
				result: 'FAILURE',
				errorCode: 'AUTH_FAILED',
				context: { method: 'password', consecutiveFailures: 5 },
			});
			expect(entries.at(-1)).toMatchObject({
				event: AUTH_FAILURE_EVENTS.rateLimitApplied,
				level: 'WARN',
				result: 'FAILURE',
				errorCode: 'AUTH_RATE_LIMITED',
				context: {
					method: 'password',
					consecutiveFailures: 5,
					waitSeconds: 30,
					lockedUntil: '2026-01-01T00:00:30.000Z',
				},
			});
			expect(entries.filter((e) => e.event === AUTH_FAILURE_EVENTS.rateLimitApplied)).toHaveLength(
				1,
			);
		});

		it('待機中の拒否とリセットを記録する', async () => {
			const { tracker, advance, authEntries } = setup();
			await failTimes(tracker, 5);
			await tracker.check();
			expect(authEntries().at(-1)).toMatchObject({
				event: AUTH_FAILURE_EVENTS.rateLimited,
				errorCode: 'AUTH_RATE_LIMITED',
				context: { method: 'password', consecutiveFailures: 5, retryAfterSeconds: 30 },
			});

			advance(30 * SECOND);
			await tracker.recordSuccess();
			expect(authEntries().at(-1)).toMatchObject({
				event: AUTH_FAILURE_EVENTS.reset,
				level: 'INFO',
				result: 'SUCCESS',
				context: { method: 'password', previousFailures: 5 },
			});
		});

		it('失敗がない状態での成功はリセットを記録しない', async () => {
			const { tracker, authEntries } = setup();
			await tracker.recordSuccess();
			expect(authEntries()).toEqual([]);
		});
	});

	describe('Fail Closed', () => {
		it('保存データが不正な場合は reject し、失敗を記録する', async () => {
			const { tracker, db, authEntries } = setup();
			await db.table('authFailureStates').put({ method: 'password', consecutiveFailures: -1 });
			await expect(tracker.check()).rejects.toMatchObject({ name: 'StorageIntegrityError' });
			await expect(tracker.recordFailure()).rejects.toMatchObject({
				name: 'StorageIntegrityError',
			});
			expect(authEntries().at(-1)).toMatchObject({
				event: AUTH_FAILURE_EVENTS.stateError,
				level: 'ERROR',
				result: 'FAILURE',
			});
		});

		it('ストレージ障害の場合は reject し、失敗を記録する', async () => {
			const broken = new AppError('STORAGE_READ_FAILED', 'broken storage');
			const { tracker, authEntries } = setup({
				dataStore: (store) => ({
					...store,
					transaction: () => Promise.reject(broken),
				}),
			});
			await expect(tracker.check()).rejects.toBe(broken);
			await expect(tracker.recordSuccess()).rejects.toBe(broken);
			expect(authEntries().at(-1)).toMatchObject({
				event: AUTH_FAILURE_EVENTS.stateError,
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});
	});
});
