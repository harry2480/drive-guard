/**
 * 設定変更が保護を弱めるかの判定（要件 FR-018、FR-022、7.1、AC-034・AC-035・AC-075）。
 *
 * 次の変更を「認証必須」（REQUIRE_AUTH）と判定し、対応する操作種別（要件 7.1）を返す。
 * - 保護対象の登録解除 → REMOVE_PROTECTION
 * - 保護範囲の縮小（recursive → self） → REDUCE_PROTECTION
 * - 認証方式の変更・認証情報の削除・リカバリーコードの再発行 → CHANGE_AUTH
 * - 設定の初期化 → RESET_CONFIG
 * - 保護を弱めるインポート（既存の保護対象の解除・範囲縮小を含む） → REDUCE_PROTECTION
 * - ログの手動削除 → DELETE_LOGS
 *
 * 保護対象の追加・保護範囲の拡大・保護を弱めないインポートは認証を要求しない（ALLOW）。
 * 入力が不正な場合は例外を投げずに拒否する（DENY、Fail Closed）。
 *
 * あわせて、認証許可を紐付ける範囲（scope）を返す。認証許可はこの範囲（アカウントと対象ID集合）に
 * 一致する場合だけ変更に使える。Google アカウントに属さない設定（認証設定・初期化・ログ）は
 * SETTINGS_SCOPE_ACCOUNT_ID と変更の種類ごとの識別子を範囲とし、別の種類の変更へ流用させない。
 *
 * 副作用のない純粋関数。chrome API・ストレージ・時刻・乱数に依存しない。
 */
import { z } from 'zod';
import type { ErrorCode } from '@/src/errors/error-codes';
import { IdentifierSchema } from '@/src/schemas/common';
import { type OperationType, ProtectionModeSchema, ResourceTypeSchema } from '@/src/schemas/enums';
import { createProtectedResourceKey } from '@/src/schemas/protected-resource';

/** Google アカウントに属さない設定変更の認証許可に使うアカウント識別子 */
export const SETTINGS_SCOPE_ACCOUNT_ID = 'extension-settings';

/** 設定変更の種類 */
const SETTINGS_CHANGE_KINDS = [
	'ADD_PROTECTED_RESOURCE',
	'REMOVE_PROTECTED_RESOURCE',
	'CHANGE_PROTECTION_MODE',
	'CHANGE_AUTH_METHOD',
	'DELETE_CREDENTIAL',
	'REISSUE_RECOVERY_CODES',
	'RESET_CONFIG',
	'IMPORT_SETTINGS',
	'DELETE_LOGS',
] as const;
export type SettingsChangeKind = (typeof SETTINGS_CHANGE_KINDS)[number];

const ResourceRefSchema = z.object({
	accountId: IdentifierSchema,
	resourceId: IdentifierSchema,
});

/** インポートの比較に使う保護ルール。ProtectedResource をそのまま渡してよい（他の項目は無視する） */
const ImportRuleSchema = z.object({
	accountId: IdentifierSchema,
	resourceType: ResourceTypeSchema,
	resourceId: IdentifierSchema,
	protectionMode: ProtectionModeSchema,
});
export type ImportRule = z.infer<typeof ImportRuleSchema>;

/**
 * 同じ保護対象（アカウント・種別・リソースID）が重複した一覧は比較できないため拒否する。
 * 空のIDなど要素の検証エラーは後続の検査を止めないため、要素がすべて正しいときだけ重複を確認する。
 * そうしないと createProtectedResourceKey が例外を投げ、DENY を返せなくなる（Fail Closed）。
 */
const ImportRulesSchema = z
	.array(ImportRuleSchema)
	.refine(
		(rules) => new Set(rules.map((rule) => createProtectedResourceKey(rule))).size === rules.length,
		{
			message: '同じ保護対象が重複している',
			when: (payload) => payload.issues.length === 0,
		},
	);

const SettingsScopedChangeSchema = z.object({
	kind: z.enum([
		'CHANGE_AUTH_METHOD',
		'DELETE_CREDENTIAL',
		'REISSUE_RECOVERY_CODES',
		'RESET_CONFIG',
		'DELETE_LOGS',
	]),
});

const SettingsChangeSchema = z.discriminatedUnion('kind', [
	ResourceRefSchema.extend({ kind: z.literal('ADD_PROTECTED_RESOURCE') }),
	ResourceRefSchema.extend({ kind: z.literal('REMOVE_PROTECTED_RESOURCE') }),
	ResourceRefSchema.extend({
		kind: z.literal('CHANGE_PROTECTION_MODE'),
		from: ProtectionModeSchema,
		to: ProtectionModeSchema,
	}),
	SettingsScopedChangeSchema.extend({ kind: z.literal('CHANGE_AUTH_METHOD') }),
	SettingsScopedChangeSchema.extend({ kind: z.literal('DELETE_CREDENTIAL') }),
	SettingsScopedChangeSchema.extend({ kind: z.literal('REISSUE_RECOVERY_CODES') }),
	SettingsScopedChangeSchema.extend({ kind: z.literal('RESET_CONFIG') }),
	z.object({
		kind: z.literal('IMPORT_SETTINGS'),
		/** インポート前の保護ルール */
		currentRules: ImportRulesSchema,
		/** インポートを適用した後の保護ルール（マージ・置換の結果） */
		resultingRules: ImportRulesSchema,
	}),
	SettingsScopedChangeSchema.extend({ kind: z.literal('DELETE_LOGS') }),
]);
export type SettingsChange = z.infer<typeof SettingsChangeSchema>;

const SettingsChangeKindOnlySchema = z.object({ kind: z.enum(SETTINGS_CHANGE_KINDS) });

type SettingsChangeReasonCode =
	/** 保護対象の追加・範囲拡大など、保護を弱めない変更 */
	| 'PROTECTION_NOT_WEAKENED'
	| 'PROTECTION_REMOVED'
	| 'PROTECTION_REDUCED'
	| 'AUTH_SETTINGS_CHANGED'
	| 'CONFIG_RESET'
	| 'IMPORT_WEAKENS_PROTECTION'
	| 'LOGS_DELETED'
	| 'INVALID_INPUT';

/** 認証許可を紐付ける範囲 */
export type SettingsChangeScope = {
	readonly accountId: string;
	readonly resourceIds: readonly string[];
};

export type SettingsChangeEvaluation =
	| {
			readonly decision: 'ALLOW';
			readonly reasonCode: 'PROTECTION_NOT_WEAKENED';
			readonly kind: SettingsChangeKind;
	  }
	| {
			readonly decision: 'REQUIRE_AUTH';
			readonly reasonCode: Exclude<
				SettingsChangeReasonCode,
				'PROTECTION_NOT_WEAKENED' | 'INVALID_INPUT'
			>;
			readonly kind: SettingsChangeKind;
			/** 認証許可の操作種別（要件 7.1） */
			readonly operationType: OperationType;
			readonly scope: SettingsChangeScope;
	  }
	| {
			readonly decision: 'DENY';
			readonly reasonCode: 'INVALID_INPUT';
			readonly errorCode: ErrorCode;
			/** 入力が不正で特定できない場合は null */
			readonly kind: SettingsChangeKind | null;
	  };

/** Google アカウントに属さない設定変更の認証範囲。変更の種類ごとに分ける */
export const settingsScopeResourceId = (kind: SettingsChangeKind): string => `settings:${kind}`;

const settingsScope = (kind: SettingsChangeKind): SettingsChangeScope => ({
	accountId: SETTINGS_SCOPE_ACCOUNT_ID,
	resourceIds: [settingsScopeResourceId(kind)],
});

const notWeakened = (kind: SettingsChangeKind): SettingsChangeEvaluation => ({
	decision: 'ALLOW',
	reasonCode: 'PROTECTION_NOT_WEAKENED',
	kind,
});

/**
 * インポート前後の保護ルールを比べ、解除または範囲縮小される保護対象のキーを返す（空なら弱めない）。
 * 新しい保護対象の追加と範囲の拡大は弱化に含めない。
 */
export function findWeakenedImportRules(
	currentRules: readonly ImportRule[],
	resultingRules: readonly ImportRule[],
): string[] {
	const resulting = new Map(resultingRules.map((rule) => [createProtectedResourceKey(rule), rule]));
	const weakened: string[] = [];
	for (const rule of currentRules) {
		const key = createProtectedResourceKey(rule);
		const after = resulting.get(key);
		if (
			after === undefined ||
			(rule.protectionMode === 'recursive' && after.protectionMode === 'self')
		) {
			weakened.push(key);
		}
	}
	return weakened.sort();
}

/**
 * 設定変更を、認証なしで適用してよいか（ALLOW）、認証が必要か（REQUIRE_AUTH）、拒否するか（DENY）判定する。
 * 入力は Zod で検証し、不正な場合は例外を投げずに拒否する（Fail Closed）。
 */
export function evaluateSettingsChange(input: unknown): SettingsChangeEvaluation {
	const parsed = SettingsChangeSchema.safeParse(input);
	if (!parsed.success) {
		// 種類だけでも読み取れればログ・表示に使う。インポートの検証失敗は専用のエラーコードにする
		const kind = SettingsChangeKindOnlySchema.safeParse(input);
		const knownKind = kind.success ? kind.data.kind : null;
		return {
			decision: 'DENY',
			reasonCode: 'INVALID_INPUT',
			errorCode:
				knownKind === 'IMPORT_SETTINGS' ? 'IMPORT_VALIDATION_FAILED' : 'PROTECTION_UNKNOWN',
			kind: knownKind,
		};
	}

	const change = parsed.data;
	switch (change.kind) {
		case 'ADD_PROTECTED_RESOURCE':
			return notWeakened(change.kind);
		case 'REMOVE_PROTECTED_RESOURCE':
			return {
				decision: 'REQUIRE_AUTH',
				reasonCode: 'PROTECTION_REMOVED',
				kind: change.kind,
				operationType: 'REMOVE_PROTECTION',
				scope: { accountId: change.accountId, resourceIds: [change.resourceId] },
			};
		case 'CHANGE_PROTECTION_MODE':
			// self は指定リソースのみ、recursive は全子孫を含む（要件 12.2）。recursive → self だけが縮小
			if (change.from === 'recursive' && change.to === 'self') {
				return {
					decision: 'REQUIRE_AUTH',
					reasonCode: 'PROTECTION_REDUCED',
					kind: change.kind,
					operationType: 'REDUCE_PROTECTION',
					scope: { accountId: change.accountId, resourceIds: [change.resourceId] },
				};
			}
			return notWeakened(change.kind);
		case 'CHANGE_AUTH_METHOD':
		case 'DELETE_CREDENTIAL':
		case 'REISSUE_RECOVERY_CODES':
			return {
				decision: 'REQUIRE_AUTH',
				reasonCode: 'AUTH_SETTINGS_CHANGED',
				kind: change.kind,
				operationType: 'CHANGE_AUTH',
				scope: settingsScope(change.kind),
			};
		case 'RESET_CONFIG':
			return {
				decision: 'REQUIRE_AUTH',
				reasonCode: 'CONFIG_RESET',
				kind: change.kind,
				operationType: 'RESET_CONFIG',
				scope: settingsScope(change.kind),
			};
		case 'DELETE_LOGS':
			return {
				decision: 'REQUIRE_AUTH',
				reasonCode: 'LOGS_DELETED',
				kind: change.kind,
				operationType: 'DELETE_LOGS',
				scope: settingsScope(change.kind),
			};
		case 'IMPORT_SETTINGS': {
			const weakened = findWeakenedImportRules(change.currentRules, change.resultingRules);
			if (weakened.length === 0) {
				return notWeakened(change.kind);
			}
			// 複数アカウントにまたがりうるため、弱化する保護対象のキー集合を範囲とする
			return {
				decision: 'REQUIRE_AUTH',
				reasonCode: 'IMPORT_WEAKENS_PROTECTION',
				kind: change.kind,
				operationType: 'REDUCE_PROTECTION',
				scope: { accountId: SETTINGS_SCOPE_ACCOUNT_ID, resourceIds: weakened },
			};
		}
	}
}
