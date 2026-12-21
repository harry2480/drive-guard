import type { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	type ExtensionState,
	LOCAL_SETTINGS_KEYS,
	LocalSchemaVersionSchema,
	type LocalSettings,
	LocalSettingsSchema,
	type SetupStatus,
} from '@/src/schemas/local-settings';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';
import {
	type LocalDataMigration,
	type LocalMigrationResult,
	runLocalMigrations,
	SCHEMA_VERSION_KEY,
} from '@/src/storage/local-schema-migration';
import { StorageIntegrityError } from '@/src/storage/storage-errors';
import { STORAGE_EVENTS, type StorageLog } from '@/src/storage/storage-log';
import { DEFAULT_GENERAL_SETTINGS, type GeneralSettings } from '@/src/types/general-settings';

/**
 * chrome.storage.local の設定ストア（要件 12.1・12.10）。
 *
 * 基本設定、スキーマバージョン、保護ルールのリビジョン、初期セットアップ状態、拡張機能の状態を
 * Zod で検証して読み書きする。読み書きに失敗した場合は AppError で reject する。
 * 保存済みのスキーマバージョンが現在のバージョンと一致しない場合（移行失敗など）は、
 * 読み込み・書き込みとも拒否し、既存データを上書きしない。
 */

/** 現在の chrome.storage.local のスキーマバージョン */
export const CURRENT_LOCAL_SCHEMA_VERSION = 1;

/** chrome.storage.local のスキーマ移行定義。バージョンを上げるときに fromVersion 順に追加する */
export const LOCAL_SCHEMA_MIGRATIONS: readonly LocalDataMigration[] = [];

export const DEFAULT_LOCAL_SETTINGS: LocalSettings = {
	schemaVersion: CURRENT_LOCAL_SCHEMA_VERSION,
	generalSettings: DEFAULT_GENERAL_SETTINGS,
	protectionRevision: 0,
	setupStatus: 'NOT_STARTED',
	extensionState: 'SETUP_REQUIRED',
};

export type SettingsInitializeResult =
	/** 初回起動で既定値を保存した */
	{ readonly status: 'created' } | LocalMigrationResult;

type MutableSettings = Omit<LocalSettings, 'schemaVersion'>;

export type SettingsStore = {
	/**
	 * ストレージを初期化する。未保存なら既定値を保存し、保存済みならスキーマ移行を適用する。
	 * 移行に失敗した場合は既存データを残したまま `failed` を返す（AC-079）。
	 */
	initialize(trace?: TraceContext | null): Promise<SettingsInitializeResult>;
	/** 全ての設定を読み込む */
	load(trace?: TraceContext | null): Promise<LocalSettings>;
	loadGeneralSettings(trace?: TraceContext | null): Promise<GeneralSettings>;
	saveGeneralSettings(settings: GeneralSettings, trace?: TraceContext | null): Promise<void>;
	loadProtectionRevision(trace?: TraceContext | null): Promise<number>;
	/** 保護ルールのリビジョンを1つ進め、新しいリビジョンを返す（要件 12.10） */
	incrementProtectionRevision(trace?: TraceContext | null): Promise<number>;
	saveSetupStatus(status: SetupStatus, trace?: TraceContext | null): Promise<void>;
	saveExtensionState(state: ExtensionState, trace?: TraceContext | null): Promise<void>;
};

export type SettingsStoreDependencies = {
	readonly storage: KeyValueStorage;
	readonly storageLog: StorageLog;
	readonly currentVersion?: number;
	readonly migrations?: readonly LocalDataMigration[];
};

const parseOrThrow = <T>(schema: z.ZodType<T>, value: unknown, target: string): T => {
	const parsed = schema.safeParse(value);
	if (!parsed.success) {
		throw new StorageIntegrityError(target, parsed.error);
	}
	return parsed.data;
};

export const createSettingsStore = (deps: SettingsStoreDependencies): SettingsStore => {
	const {
		storage,
		storageLog,
		currentVersion = CURRENT_LOCAL_SCHEMA_VERSION,
		migrations = LOCAL_SCHEMA_MIGRATIONS,
	} = deps;

	/** 保存済みのバージョンが現在のバージョンと一致することを確認する */
	const assertCurrentVersion = (stored: unknown): void => {
		const version = parseOrThrow(LocalSchemaVersionSchema, stored, SCHEMA_VERSION_KEY);
		if (version !== currentVersion) {
			throw new AppError(
				'STORAGE_READ_FAILED',
				`Stored schema version ${version} does not match current version ${currentVersion}`,
			);
		}
	};

	const readAll = async (): Promise<LocalSettings> => {
		const raw = await storage.get(LOCAL_SETTINGS_KEYS);
		assertCurrentVersion(raw[SCHEMA_VERSION_KEY]);
		return parseOrThrow(LocalSettingsSchema, raw, 'chrome.storage.local');
	};

	const load = (trace?: TraceContext | null) =>
		storageLog.run(
			{
				event: STORAGE_EVENTS.settingsRead,
				message: '設定の読み込み',
				level: 'DEBUG',
				failureCode: 'STORAGE_READ_FAILED',
				context: { keys: [...LOCAL_SETTINGS_KEYS] },
				trace,
			},
			readAll,
		);

	/** 書き込む前にバージョンを確認し、移行前・移行失敗のデータを新しい形式で上書きしない */
	const write = <K extends keyof MutableSettings>(
		key: K,
		value: MutableSettings[K],
		trace: TraceContext | null | undefined,
	) =>
		storageLog.run(
			{
				event: STORAGE_EVENTS.settingsWrite,
				message: '設定の保存',
				level: 'INFO',
				failureCode: 'STORAGE_WRITE_FAILED',
				context: { keys: [key] },
				trace,
			},
			async () => {
				const validated = LocalSettingsSchema.shape[key].safeParse(value);
				if (!validated.success) {
					throw new AppError('STORAGE_WRITE_FAILED', `Invalid value for ${key}`);
				}
				const raw = await storage.get([SCHEMA_VERSION_KEY]);
				assertCurrentVersion(raw[SCHEMA_VERSION_KEY]);
				await storage.set({ [key]: validated.data });
			},
		);

	const initialize = async (trace?: TraceContext | null): Promise<SettingsInitializeResult> => {
		const stored = await storageLog.run(
			{
				event: STORAGE_EVENTS.initialize,
				message: 'ストレージの初期化',
				level: 'INFO',
				failureCode: 'STORAGE_READ_FAILED',
				trace,
			},
			async () => {
				const all = await storage.getAll();
				if (Object.keys(all).length === 0) {
					// 初回起動。既存データがない場合に限り既定値を保存する
					await storage.set({ ...DEFAULT_LOCAL_SETTINGS, schemaVersion: currentVersion });
					return null;
				}
				// バージョンが読めないデータは移行も初期化もせず、整合性エラーとして扱う
				return parseOrThrow(LocalSchemaVersionSchema, all[SCHEMA_VERSION_KEY], SCHEMA_VERSION_KEY);
			},
			(version) => ({ created: version === null, storedVersion: version }),
		);
		if (stored === null) {
			return { status: 'created' };
		}
		const result = await runLocalMigrations({
			storage,
			storageLog,
			storedVersion: stored,
			targetVersion: currentVersion,
			migrations,
			trace,
		});
		if (result.status === 'failed') {
			return result;
		}
		// 移行後のデータが現在のスキーマに合うことを確認する。合わない場合は整合性エラーとして reject する
		await load(trace);
		return result;
	};

	return {
		initialize,
		load,
		loadGeneralSettings: async (trace) => (await load(trace)).generalSettings,
		saveGeneralSettings: (settings, trace) => write('generalSettings', settings, trace),
		loadProtectionRevision: async (trace) => (await load(trace)).protectionRevision,
		// chrome.storage.local にはトランザクションがないため、保護ルールの更新は
		// Service Worker の単一の経路から行う前提とする
		incrementProtectionRevision: async (trace) => {
			const next = (await load(trace)).protectionRevision + 1;
			await write('protectionRevision', next, trace);
			return next;
		},
		saveSetupStatus: (status, trace) => write('setupStatus', status, trace),
		saveExtensionState: (state, trace) => write('extensionState', state, trace),
	};
};
