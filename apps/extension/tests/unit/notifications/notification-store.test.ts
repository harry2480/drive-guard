import { describe, expect, it, vi } from 'vitest';
import {
	ACTIVE_NOTIFICATIONS_KEY,
	createNotificationStore,
	type StorageChangeEvent,
	subscribeNotificationChanges,
} from '@/src/notifications/notification-store';
import type { ActiveNotification } from '@/src/schemas/active-notification';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import { uuid } from '../helpers/log-entry-fixture';

const notification: ActiveNotification = {
	id: uuid(1),
	causeKey: 'log:storage:storage.write:STORAGE_WRITE_FAILED:ERROR',
	level: 'ERROR',
	channels: ['BADGE', 'RELATED_SCREEN'],
	persistent: false,
	module: 'storage',
	event: 'storage.write',
	errorCode: 'STORAGE_WRITE_FAILED',
	message: '保存に失敗しました',
	firstOccurredAt: 0,
	lastOccurredAt: 10,
	lastNotifiedAt: 0,
	occurrenceCount: 2,
	suppressedCount: 1,
};

const storageWith = (data: Record<string, unknown>): KeyValueStorage => ({
	get: (keys) => Promise.resolve(Object.fromEntries(keys.map((key) => [key, data[key]]))),
	getAll: () => Promise.resolve({ ...data }),
	set: (items) => {
		Object.assign(data, items);
		return Promise.resolve();
	},
	remove: () => Promise.resolve(),
});

describe('createNotificationStore', () => {
	it('保存した通知を読み込める', async () => {
		const data: Record<string, unknown> = {};
		const store = createNotificationStore(storageWith(data));
		await store.save([notification]);
		expect(data[ACTIVE_NOTIFICATIONS_KEY]).toEqual([notification]);
		expect(await store.load()).toEqual([notification]);
	});

	it('未保存の場合は空配列を返す', async () => {
		expect(await createNotificationStore(storageWith({})).load()).toEqual([]);
	});

	it('形式が不正な値は STORAGE_READ_FAILED で reject し、値そのものはメッセージに含めない', async () => {
		const store = createNotificationStore(
			storageWith({
				[ACTIVE_NOTIFICATIONS_KEY]: [{ ...notification, errorCode: 'secret-value', extra: 1 }],
			}),
		);
		const error = await store.load().catch((caught: unknown) => caught);
		expect(error).toMatchObject({ code: 'STORAGE_READ_FAILED' });
		expect(String((error as Error).message)).not.toContain('secret-value');
	});

	it('形式が不正な通知は保存しない', async () => {
		const data: Record<string, unknown> = {};
		const store = createNotificationStore(storageWith(data));
		await expect(store.save([{ ...notification, occurrenceCount: 0 }])).rejects.toMatchObject({
			code: 'STORAGE_WRITE_FAILED',
		});
		expect(data).toEqual({});
	});
});

describe('subscribeNotificationChanges', () => {
	it('通知のキーが変わったときだけ listener を呼び、解除できる', () => {
		let registered: ((changes: Record<string, unknown>) => void) | null = null;
		const event: StorageChangeEvent = {
			addListener: (listener) => {
				registered = listener;
			},
			removeListener: vi.fn(),
		};
		const listener = vi.fn();
		const unsubscribe = subscribeNotificationChanges(event, listener);
		registered!({ other: {} });
		expect(listener).not.toHaveBeenCalled();
		registered!({ [ACTIVE_NOTIFICATIONS_KEY]: {} });
		expect(listener).toHaveBeenCalledTimes(1);
		unsubscribe();
		expect(event.removeListener).toHaveBeenCalledWith(registered);
	});
});
