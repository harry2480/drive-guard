import { z } from 'zod';
import { IdentifierSchema, TimestampSchema } from '@/src/schemas/common';
import { ProtectionModeSchema, ResourceTypeSchema } from '@/src/schemas/enums';
import { createProtectedResourceKey } from '@/src/schemas/protected-resource';

/**
 * 保護設定のエクスポートファイル（要件 FR-022、UI-014、AC-072・AC-074）。
 *
 * 保護対象ごとに、保護ルールの復元に必要な項目（アカウント・種別・リソースID・保護範囲・表示名）だけを持つ。
 * パスワードハッシュ、リカバリーコード、認証器の秘密情報、認証許可は項目として定義せず、
 * strictObject で未定義の項目を含むファイルを拒否する（秘密情報を紛れ込ませたファイルを取り込まない）。
 * 端末固有の情報（内部ID、確認状態、祖先チェーン、日時）も含めない。
 */

/** ファイル形式の識別子。別の JSON を誤って取り込まないために照合する */
export const PROTECTION_SETTINGS_FILE_FORMAT = 'drive-guard.protection-settings';

/** 現在のスキーマバージョン。構造を変える場合は上げ、古いバージョンの移行を定義する */
export const PROTECTION_SETTINGS_SCHEMA_VERSION = 1;

/** 1ファイルに含められる保護対象の上限 */
export const MAX_PROTECTION_SETTINGS_ENTRIES = 10_000;

/** 表示名の上限文字数 */
const MAX_DISPLAY_NAME_LENGTH = 1000;

const ProtectionSettingsEntrySchema = z
	.strictObject({
		accountId: IdentifierSchema,
		resourceType: ResourceTypeSchema,
		resourceId: IdentifierSchema,
		protectionMode: ProtectionModeSchema,
		displayName: z.string().max(MAX_DISPLAY_NAME_LENGTH),
	})
	.superRefine((value, ctx) => {
		// 保護単位（要件 5.1）: ファイルは self のみ、共有ドライブは recursive のみ
		if (
			(value.resourceType === 'file' && value.protectionMode !== 'self') ||
			(value.resourceType === 'drive' && value.protectionMode !== 'recursive')
		) {
			ctx.addIssue({
				code: 'custom',
				path: ['protectionMode'],
				message: 'リソース種別に対して指定できない保護範囲',
			});
		}
	});
export type ProtectionSettingsEntry = z.infer<typeof ProtectionSettingsEntrySchema>;

const ProtectionSettingsFileSchema = z.strictObject({
	format: z.literal(PROTECTION_SETTINGS_FILE_FORMAT),
	schemaVersion: z.literal(PROTECTION_SETTINGS_SCHEMA_VERSION),
	exportedAt: TimestampSchema,
	protectedResources: z
		.array(ProtectionSettingsEntrySchema)
		.max(MAX_PROTECTION_SETTINGS_ENTRIES)
		.refine(
			(entries) =>
				new Set(entries.map((entry) => createProtectedResourceKey(entry))).size === entries.length,
			{
				message: '同じ保護対象が重複している',
				// 不正な項目があるとキーを作れないため、項目の検証が通った場合だけ重複を確認する
				when: (payload) => payload.issues.length === 0,
			},
		),
});
export type ProtectionSettingsFile = z.infer<typeof ProtectionSettingsFileSchema>;

/** ファイル形式とスキーマバージョンだけを先に読む。バージョン違いを構造の不正と区別して伝えるため */
const ProtectionSettingsHeaderSchema = z.object({
	format: z.literal(PROTECTION_SETTINGS_FILE_FORMAT),
	schemaVersion: z.number(),
});

/** インポートファイルを拒否した理由 */
export type ProtectionSettingsFileRejection =
	/** JSON として読めない */
	| 'invalid_json'
	/** 保護設定のエクスポートファイルではない */
	| 'invalid_format'
	/** 対応していないスキーマバージョン */
	| 'unsupported_version'
	/** 項目の不足・型の不一致・未定義の項目・重複など */
	| 'invalid_schema';

export type ProtectionSettingsFileParseResult =
	| { readonly ok: true; readonly file: ProtectionSettingsFile }
	| {
			readonly ok: false;
			readonly reason: ProtectionSettingsFileRejection;
			/** 不正な項目のパス（値は機密情報を含みうるため残さない） */
			readonly issuePaths: readonly string[];
	  };

const reject = (
	reason: ProtectionSettingsFileRejection,
	issuePaths: readonly string[] = [],
): ProtectionSettingsFileParseResult => ({ ok: false, reason, issuePaths });

/**
 * インポートファイルの内容を検証する。1件でも不正があればファイル全体を拒否する（AC-074）。
 * 例外は投げず、拒否理由を返す。
 */
export function parseProtectionSettingsFile(text: string): ProtectionSettingsFileParseResult {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		// 構文エラーの詳細（入力の一部を含みうる）は残さず、理由だけを返す
		return reject('invalid_json');
	}
	const header = ProtectionSettingsHeaderSchema.safeParse(json);
	if (!header.success) {
		return reject('invalid_format');
	}
	if (header.data.schemaVersion !== PROTECTION_SETTINGS_SCHEMA_VERSION) {
		return reject('unsupported_version');
	}
	const parsed = ProtectionSettingsFileSchema.safeParse(json);
	if (!parsed.success) {
		return reject(
			'invalid_schema',
			parsed.error.issues.map((issue) => issue.path.join('.') || '(root)'),
		);
	}
	return { ok: true, file: parsed.data };
}
