import Dexie, { type DexieOptions, type Transaction } from 'dexie';
import type { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import { AuthCredentialSchema } from '@/src/schemas/auth-credential';
import { AuthFailureStateSchema } from '@/src/schemas/auth-failure-state';
import { GoogleAccountSchema } from '@/src/schemas/google-account';
import { OperationRecordSchema } from '@/src/schemas/operation-record';
import { ProtectedResourceSchema } from '@/src/schemas/protected-resource';
import { RecoveryCodeSchema } from '@/src/schemas/recovery-code';
import { ResourceMetadataSchema } from '@/src/schemas/resource-metadata';

/**
 * IndexedDB（Dexie.js）のデータベース定義（要件 12.1）。
 *
 * 構造化ログはログ側（#26）で別のデータベースに保存するため、ここには含めない。
 * スキーマ移行は Dexie のバージョンとして段階的に定義する。Dexie は移行を versionchange
 * トランザクションで実行するため、移行処理が失敗した場合は全体が中断され、既存データはそのまま残る（AC-079）。
 */

export const DATA_DATABASE_NAME = 'drive-guard-data';

/** テーブル名と、各テーブルの保存データを検証する Zod スキーマ */
export const DATA_TABLE_SCHEMAS = {
	protectedResources: ProtectedResourceSchema,
	googleAccounts: GoogleAccountSchema,
	resourceMetadata: ResourceMetadataSchema,
	authCredentials: AuthCredentialSchema,
	recoveryCodes: RecoveryCodeSchema,
	operationRecords: OperationRecordSchema,
	authFailureStates: AuthFailureStateSchema,
} as const satisfies Record<string, z.ZodType>;

export type DataTableName = keyof typeof DATA_TABLE_SCHEMAS;
export type DataTableRecord<N extends DataTableName> = z.infer<(typeof DATA_TABLE_SCHEMAS)[N]>;

export const DATA_TABLE_NAMES = Object.keys(DATA_TABLE_SCHEMAS) as DataTableName[];

export type DataDatabaseVersion = {
	readonly version: number;
	/**
	 * Dexie のストア定義（主キーとインデックス）。そのバージョンに存在するテーブルは変更の有無にかかわらず全て書く。
	 * 後のバージョンで追加したテーブルは、それより前のバージョンには書かない
	 */
	readonly stores: Readonly<Partial<Record<DataTableName, string>>>;
	/** 前のバージョンからのデータ移行。失敗した場合は throw する */
	readonly upgrade?: (transaction: Transaction) => Promise<void>;
};

/** データベースのバージョン定義。バージョンを上げるときは末尾に追加し、既存の定義は変更しない */
export const DATA_DATABASE_VERSIONS: readonly DataDatabaseVersion[] = [
	{
		version: 1,
		stores: {
			// 保護対象の一意キーは accountId・resourceType・resourceId の組み合わせ（要件 12.2）
			protectedResources: 'id, &[accountId+resourceType+resourceId], accountId',
			googleAccounts: 'id, email',
			resourceMetadata: '[accountId+resourceId], accountId',
			authCredentials: 'id, type',
			recoveryCodes: 'id',
			operationRecords: 'id, status, startedAt',
		},
	},
	{
		// 認証失敗回数と待機状態を追加する（#42、要件 FR-016）。既存テーブルは変更しない
		version: 2,
		stores: {
			protectedResources: 'id, &[accountId+resourceType+resourceId], accountId',
			googleAccounts: 'id, email',
			resourceMetadata: '[accountId+resourceId], accountId',
			authCredentials: 'id, type',
			recoveryCodes: 'id',
			operationRecords: 'id, status, startedAt',
			authFailureStates: 'method',
		},
	},
];

export type DataDatabaseOptions = {
	readonly name?: string;
	readonly versions?: readonly DataDatabaseVersion[];
	/** テストでは fake-indexeddb の実装を渡す */
	readonly indexedDB?: DexieOptions['indexedDB'];
	readonly IDBKeyRange?: DexieOptions['IDBKeyRange'];
};

/** データベースを作る。実際に開くのは最初のアクセス時か `open()` の呼び出し時 */
export function createDataDatabase(options: DataDatabaseOptions = {}): Dexie {
	const {
		name = DATA_DATABASE_NAME,
		versions = DATA_DATABASE_VERSIONS,
		indexedDB,
		IDBKeyRange,
	} = options;
	const db = new Dexie(name, {
		...(indexedDB === undefined ? {} : { indexedDB }),
		...(IDBKeyRange === undefined ? {} : { IDBKeyRange }),
	});
	for (const definition of versions) {
		const version = db.version(definition.version).stores({ ...definition.stores });
		const { upgrade } = definition;
		if (upgrade !== undefined) {
			version.upgrade(async (transaction) => {
				try {
					await upgrade(transaction);
				} catch (error) {
					throw new AppError(
						'MIGRATION_FAILED',
						`Database upgrade to version ${definition.version} failed`,
						{ cause: error },
					);
				}
			});
		}
	}
	return db;
}
