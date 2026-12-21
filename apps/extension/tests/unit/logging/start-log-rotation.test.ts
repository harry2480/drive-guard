import 'fake-indexeddb/auto';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase, type LogDatabase } from '@/src/logging/log-database';
import { startLogRotation } from '@/src/logging/start-log-rotation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

let db: LogDatabase;
let dbCount = 0;
let idCount = 0;

beforeEach(() => {
	fakeBrowser.reset();
	db = createLogDatabase(`test-start-rotation-${++dbCount}`);
});

afterEach(async () => {
	db.close();
	await db.delete({ disableAutoOpen: false });
});

describe('startLogRotation', () => {
	it('ブラウザ起動時にローテーションを実行し、結果をログに保存する', async () => {
		const onError = vi.fn();
		startLogRotation({
			db,
			alarms: fakeBrowser.alarms,
			runtime: fakeBrowser.runtime,
			extensionVersion: '1.0.0',
			now: () => Date.parse('2026-06-01T00:00:00.000Z'),
			generateId: () => `00000000-0000-4000-8000-${String(++idCount).padStart(12, '0')}`,
			onError,
		});

		await fakeBrowser.runtime.onStartup.trigger();

		const store = new IndexedDbLogStore(db);
		await vi.waitFor(async () => {
			const logs = await store.list();
			expect(logs.map((log) => log.result)).toEqual(['STARTED', 'SUCCESS']);
		});
		expect(onError).not.toHaveBeenCalled();
	});
});
