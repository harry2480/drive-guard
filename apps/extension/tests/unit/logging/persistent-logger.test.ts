import 'fake-indexeddb/auto';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase } from '@/src/logging/log-database';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import { describe, expect, it } from 'vitest';

describe('createPersistentLogger', () => {
	it('IndexedDB にログを永続保存する Logger を作る', async () => {
		const database = createLogDatabase('drive-guard-logs-persistent-logger-test');
		const logger = createPersistentLogger({ module: 'popup', extensionVersion: '1.2.3', database });

		const entry = await logger.log({
			level: 'INFO',
			category: 'SYSTEM',
			event: 'system.test',
			message: 'テスト',
			result: 'SUCCESS',
		});

		expect(await new IndexedDbLogStore(database).get(entry.id)).toMatchObject({
			module: 'popup',
			extensionVersion: '1.2.3',
			event: 'system.test',
		});
		database.close();
	});
});
