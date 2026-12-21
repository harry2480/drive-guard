import { z } from 'zod';
import { LANGUAGE_PREFERENCES } from '@/src/i18n/locale';
import { type GeneralSettings, THEME_PREFERENCES } from '@/src/types/general-settings';

/** 一般設定（UI-015）。chrome.storage.local に保存する基本設定 */
export const GeneralSettingsSchema = z.object({
	language: z.enum(LANGUAGE_PREFERENCES),
	theme: z.enum(THEME_PREFERENCES),
}) satisfies z.ZodType<GeneralSettings>;

/** 拡張機能の状態（要件 13.3） */
export const EXTENSION_STATES = [
	'SETUP_REQUIRED',
	'INITIALIZING',
	'ACTIVE',
	'DEGRADED',
	'ERROR',
] as const;
export const ExtensionStateSchema = z.enum(EXTENSION_STATES);
export type ExtensionState = z.infer<typeof ExtensionStateSchema>;

/** 初期セットアップ（UI-001）の進行状態 */
export const SETUP_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'] as const;
export const SetupStatusSchema = z.enum(SETUP_STATUSES);
export type SetupStatus = z.infer<typeof SetupStatusSchema>;

/** 保護ルールのリビジョン。保護設定を変更するたびに増やす（要件 12.10） */
export const ProtectionRevisionSchema = z.int().nonnegative();

/** chrome.storage.local のスキーマバージョン */
export const LocalSchemaVersionSchema = z.int().positive();

/**
 * chrome.storage.local に保存するデータ（要件 12.1）。
 * キーはそのまま chrome.storage.local のキーとして使う。
 */
export const LocalSettingsSchema = z.object({
	schemaVersion: LocalSchemaVersionSchema,
	generalSettings: GeneralSettingsSchema,
	protectionRevision: ProtectionRevisionSchema,
	setupStatus: SetupStatusSchema,
	extensionState: ExtensionStateSchema,
});
export type LocalSettings = z.infer<typeof LocalSettingsSchema>;

/** chrome.storage.local に保存するキーの一覧 */
export const LOCAL_SETTINGS_KEYS = Object.keys(
	LocalSettingsSchema.shape,
) as (keyof LocalSettings)[];
