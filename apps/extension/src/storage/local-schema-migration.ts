import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { TraceContext } from '@/src/logging/trace-context';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import { STORAGE_EVENTS, type StorageLog } from '@/src/storage/storage-log';

/**
 * chrome.storage.local のスキーマ移行（要件 12.10、AC-078・AC-079）。
 *
 * - 移行は1バージョンずつ段階的に適用し、各段階の結果をスキーマバージョンと同じ書き込みで保存する。
 *   途中で失敗しても、それまでに完了した段階のデータは整合した状態で残り、次回はその続きから再開する。
 * - 失敗した段階のデータは書き込まず、既存データを初期化・削除しない。
 */

/** スキーマバージョンを保存するキー */
export const SCHEMA_VERSION_KEY = 'schemaVersion';

export type LocalDataMigration = {
	/** 移行元のバージョン。移行後のバージョンは fromVersion + 1 */
	readonly fromVersion: number;
	readonly description: string;
	/**
	 * 移行元のデータ（スキーマバージョン以外の全キー）から移行後のデータを作る。
	 * 副作用を持たせない。移行できない場合は throw する。
	 */
	migrate(data: Readonly<Record<string, unknown>>): Record<string, unknown>;
};

export type LocalMigrationResult =
	| { readonly status: 'up-to-date'; readonly version: number }
	| { readonly status: 'migrated'; readonly fromVersion: number; readonly toVersion: number }
	| {
			readonly status: 'failed';
			readonly fromVersion: number;
			/** 保存済みの到達バージョン。失敗した段階より前の段階は保存されている */
			readonly reachedVersion: number;
			readonly errorCode: ErrorCode;
			readonly error: AppError;
	  };

export type LocalMigrationInput = {
	readonly storage: KeyValueStorage;
	readonly storageLog: StorageLog;
	/** 保存済みのスキーマバージョン */
	readonly storedVersion: number;
	readonly targetVersion: number;
	readonly migrations: readonly LocalDataMigration[];
	readonly trace?: TraceContext | null;
};

const withoutVersion = (data: Readonly<Record<string, unknown>>): Record<string, unknown> =>
	Object.fromEntries(Object.entries(data).filter(([key]) => key !== SCHEMA_VERSION_KEY));

/** 移行定義の欠落・重複を検出する。失敗時は1件も適用しない */
const planMigrations = (
	storedVersion: number,
	targetVersion: number,
	migrations: readonly LocalDataMigration[],
): LocalDataMigration[] => {
	if (storedVersion > targetVersion) {
		throw new AppError(
			'MIGRATION_FAILED',
			`Stored schema version ${storedVersion} is newer than supported version ${targetVersion}`,
		);
	}
	const plan: LocalDataMigration[] = [];
	for (let version = storedVersion; version < targetVersion; version++) {
		const candidates = migrations.filter((migration) => migration.fromVersion === version);
		const [migration] = candidates;
		if (candidates.length !== 1 || migration === undefined) {
			throw new AppError(
				'MIGRATION_FAILED',
				`Expected exactly one migration from version ${version}, found ${candidates.length}`,
			);
		}
		plan.push(migration);
	}
	return plan;
};

export async function runLocalMigrations(
	input: LocalMigrationInput,
): Promise<LocalMigrationResult> {
	const { storage, storageLog, storedVersion, targetVersion, migrations, trace } = input;
	if (storedVersion === targetVersion) {
		return { status: 'up-to-date', version: storedVersion };
	}

	let reachedVersion = storedVersion;
	try {
		const plan = await storageLog.run(
			{
				event: STORAGE_EVENTS.migration,
				message: 'スキーマ移行の計画',
				level: 'INFO',
				failureCode: 'MIGRATION_FAILED',
				context: { fromVersion: storedVersion, toVersion: targetVersion },
				trace,
			},
			async () => planMigrations(storedVersion, targetVersion, migrations),
			(steps) => ({ steps: steps.length }),
		);

		for (const migration of plan) {
			const toVersion = migration.fromVersion + 1;
			await storageLog.run(
				{
					event: STORAGE_EVENTS.migration,
					message: `スキーマ移行（${migration.description}）`,
					level: 'INFO',
					failureCode: 'MIGRATION_FAILED',
					context: { fromVersion: migration.fromVersion, toVersion },
					trace,
				},
				async () => {
					const current = withoutVersion(await storage.getAll());
					// 移行結果を作れなかった場合は何も書き込まない
					const next = withoutVersion(migration.migrate(structuredClone(current)));
					// 移行後のデータとバージョンを1回の書き込みで保存し、データとバージョンの不一致を防ぐ
					await storage.set({ ...next, [SCHEMA_VERSION_KEY]: toVersion });
					const removedKeys = Object.keys(current).filter((key) => !Object.hasOwn(next, key));
					if (removedKeys.length > 0) {
						await storage.remove(removedKeys);
					}
				},
			);
			reachedVersion = toVersion;
		}
	} catch (caught) {
		const error =
			caught instanceof AppError ? caught : new AppError('MIGRATION_FAILED', String(caught));
		return {
			status: 'failed',
			fromVersion: storedVersion,
			reachedVersion,
			errorCode: error.code,
			error,
		};
	}
	return { status: 'migrated', fromVersion: storedVersion, toVersion: targetVersion };
}
