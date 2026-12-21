import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { createDataDatabase, type DataDatabaseVersion } from '@/src/storage/data-database';
import { createChromeLocalStorage, type KeyValueStorage } from '@/src/storage/key-value-storage';
import { createStorageLog } from '@/src/storage/storage-log';

/** テスト用の固定値。実在のアカウント情報・秘密情報は含めない */
const T0 = Date.parse('2026-01-01T00:00:00.000Z');

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** 時刻と UUID を固定した Logger と、記録先のインメモリ LogSink を作る */
export const createTestStorageLog = () => {
	let idCount = 0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'storage',
		sink,
		extensionVersion: '0.0.0',
		now: () => T0,
		generateId: () => uuid(++idCount),
	});
	return { sink, storageLog: createStorageLog(logger) };
};

/** chrome.storage.local（fakeBrowser）のラッパーに、メソッド単位で障害を注入する */
export const createTestKeyValueStorage = (
	overrides: Partial<KeyValueStorage> = {},
): KeyValueStorage => ({ ...createChromeLocalStorage(), ...overrides });

/** fake-indexeddb 上にテストごとに独立したデータベースを作る */
export const createTestDatabase = (
	options: { indexedDB?: IDBFactory; versions?: readonly DataDatabaseVersion[] } = {},
) =>
	createDataDatabase({
		name: 'drive-guard-data-test',
		indexedDB: options.indexedDB ?? new IDBFactory(),
		IDBKeyRange,
		...(options.versions === undefined ? {} : { versions: options.versions }),
	});

export const protectedResource = (
	overrides: Partial<ProtectedResource> = {},
): ProtectedResource => ({
	id: uuid(1001),
	accountId: 'account-1',
	resourceId: 'folder-1',
	resourceType: 'folder',
	protectionMode: 'recursive',
	displayName: 'テストフォルダ',
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: null,
	verificationStatus: 'verified',
	ancestorIds: [],
	ancestorsComplete: true,
	ancestorsRecordedAt: null,
	...overrides,
});

export { uuid };
