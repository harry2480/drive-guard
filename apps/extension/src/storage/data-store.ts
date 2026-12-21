import type Dexie from 'dexie';
import type { IndexableType } from 'dexie';
import { AppError } from '@/src/errors/app-error';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	DATA_TABLE_SCHEMAS,
	type DataTableName,
	type DataTableRecord,
} from '@/src/storage/data-database';
import { StorageIntegrityError, toStorageError } from '@/src/storage/storage-errors';
import { STORAGE_EVENTS, type StorageLog } from '@/src/storage/storage-log';

/**
 * IndexedDB のデータストア（要件 12.1・12.10）。
 *
 * - 書き込む前と読み込んだ後に、テーブルごとの Zod スキーマで検証する。
 *   読み込んだデータがスキーマに合わない場合は StorageIntegrityError で reject する。
 * - 複数データの整合性が必要な更新は `transaction` で行う。途中で失敗した場合は全ての変更を取り消す。
 * - トランザクション内ではログを書かない（IndexedDB 以外の非同期処理を待つとトランザクションが
 *   自動で確定してしまうため）。開始・終了・失敗はトランザクションの外で記録する。
 */

/** 検証付きでテーブルを読み書きする。ログは記録しない */
export type ValidatedTable<N extends DataTableName> = {
	get(key: IndexableType): Promise<DataTableRecord<N> | undefined>;
	getAll(): Promise<DataTableRecord<N>[]>;
	/** インデックスの値が一致するレコードを返す */
	getByIndex(index: string, value: IndexableType): Promise<DataTableRecord<N>[]>;
	put(record: DataTableRecord<N>): Promise<void>;
	bulkPut(records: readonly DataTableRecord<N>[]): Promise<void>;
	delete(key: IndexableType): Promise<void>;
};

export type ValidatedTables = { readonly [N in DataTableName]: ValidatedTable<N> };

const validateForRead = <N extends DataTableName>(name: N, value: unknown): DataTableRecord<N> => {
	const parsed = DATA_TABLE_SCHEMAS[name].safeParse(value);
	if (!parsed.success) {
		throw new StorageIntegrityError(name, parsed.error);
	}
	return parsed.data as DataTableRecord<N>;
};

const validateForWrite = <N extends DataTableName>(name: N, value: unknown): DataTableRecord<N> => {
	const parsed = DATA_TABLE_SCHEMAS[name].safeParse(value);
	if (!parsed.success) {
		// 値には機密情報が含まれうるため、不正なフィールド名だけを残す
		const paths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError('STORAGE_WRITE_FAILED', `Invalid data for ${name}: ${paths.join(', ')}`);
	}
	return parsed.data as DataTableRecord<N>;
};

const createValidatedTable = <N extends DataTableName>(db: Dexie, name: N): ValidatedTable<N> => {
	const table = db.table(name);
	return {
		get: async (key) => {
			const value: unknown = await table.get(key);
			return value === undefined ? undefined : validateForRead(name, value);
		},
		getAll: async () => (await table.toArray()).map((value) => validateForRead(name, value)),
		getByIndex: async (index, value) =>
			(await table.where(index).equals(value).toArray()).map((record) =>
				validateForRead(name, record),
			),
		put: async (record) => {
			await table.put(validateForWrite(name, record));
		},
		bulkPut: async (records) => {
			await table.bulkPut(records.map((record) => validateForWrite(name, record)));
		},
		delete: (key) => table.delete(key),
	};
};

export type DataStore = {
	/** データベースを開く（必要ならスキーマ移行を実行する）。失敗した場合は reject する */
	open(trace?: TraceContext | null): Promise<void>;
	get<N extends DataTableName>(
		name: N,
		key: IndexableType,
		trace?: TraceContext | null,
	): Promise<DataTableRecord<N> | undefined>;
	getAll<N extends DataTableName>(
		name: N,
		trace?: TraceContext | null,
	): Promise<DataTableRecord<N>[]>;
	getByIndex<N extends DataTableName>(
		name: N,
		index: string,
		value: IndexableType,
		trace?: TraceContext | null,
	): Promise<DataTableRecord<N>[]>;
	put<N extends DataTableName>(
		name: N,
		record: DataTableRecord<N>,
		trace?: TraceContext | null,
	): Promise<void>;
	delete(name: DataTableName, key: IndexableType, trace?: TraceContext | null): Promise<void>;
	/**
	 * 指定したテーブルに対する読み書きを1つのトランザクションで実行する。
	 * `task` の中では渡されたテーブルだけを使い、IndexedDB 以外の非同期処理を待たない。
	 */
	transaction<T>(
		names: readonly DataTableName[],
		task: (tables: ValidatedTables) => Promise<T>,
		trace?: TraceContext | null,
	): Promise<T>;
};

export type DataStoreDependencies = {
	readonly db: Dexie;
	readonly storageLog: StorageLog;
};

export const createDataStore = ({ db, storageLog }: DataStoreDependencies): DataStore => {
	const tables = Object.fromEntries(
		Object.keys(DATA_TABLE_SCHEMAS).map((name) => [
			name,
			createValidatedTable(db, name as DataTableName),
		]),
	) as unknown as ValidatedTables;

	const read = <T>(
		name: DataTableName,
		trace: TraceContext | null | undefined,
		task: () => Promise<T>,
		describe?: (result: T) => Record<string, number>,
	) =>
		storageLog.run(
			{
				event: STORAGE_EVENTS.dataRead,
				message: 'データの読み込み',
				level: 'DEBUG',
				failureCode: 'STORAGE_READ_FAILED',
				context: { table: name },
				trace,
			},
			task,
			describe,
		);

	const transaction = async <T>(
		names: readonly DataTableName[],
		task: (tables: ValidatedTables) => Promise<T>,
		trace?: TraceContext | null,
	): Promise<T> => {
		const span = await storageLog.logger.startSpan({
			level: 'DEBUG',
			category: 'STORAGE',
			event: STORAGE_EVENTS.transaction,
			message: 'トランザクションを開始しました',
			parent: trace,
			context: { tables: [...names] },
		});
		let result: T;
		try {
			result = await db.transaction('rw', [...names], () => task(tables));
		} catch (caught) {
			const error = toStorageError(caught, 'STORAGE_WRITE_FAILED');
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: 'トランザクションが失敗し、変更を取り消しました',
				error,
				context: {
					tables: [...names],
					...(error instanceof StorageIntegrityError ? { issuePaths: error.issuePaths } : {}),
				},
			});
			throw error;
		}
		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: 'トランザクションを確定しました',
		});
		return result;
	};

	return {
		open: (trace) =>
			storageLog.run(
				{
					event: STORAGE_EVENTS.initialize,
					message: 'データベースの初期化',
					level: 'INFO',
					failureCode: 'STORAGE_READ_FAILED',
					context: { database: db.name },
					trace,
				},
				async () => {
					await db.open();
				},
				() => ({ version: db.verno }),
			),
		get: (name, key, trace) => read(name, trace, () => tables[name].get(key)),
		getAll: (name, trace) =>
			read(
				name,
				trace,
				() => tables[name].getAll(),
				(records) => ({ count: records.length }),
			),
		getByIndex: (name, index, value, trace) =>
			read(
				name,
				trace,
				() => tables[name].getByIndex(index, value),
				(records) => ({ count: records.length }),
			),
		put: (name, record, trace) =>
			storageLog.run(
				{
					event: STORAGE_EVENTS.dataWrite,
					message: 'データの更新',
					level: 'INFO',
					failureCode: 'STORAGE_WRITE_FAILED',
					context: { table: name },
					trace,
				},
				() => tables[name].put(record),
			),
		delete: (name, key, trace) =>
			storageLog.run(
				{
					event: STORAGE_EVENTS.dataDelete,
					message: 'データの削除',
					level: 'INFO',
					failureCode: 'STORAGE_WRITE_FAILED',
					context: { table: name },
					trace,
				},
				() => tables[name].delete(key),
			),
		transaction,
	};
};
