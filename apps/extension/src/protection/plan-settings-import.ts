/**
 * 保護設定インポートのマージ計画（要件 FR-022、AC-073・AC-075）。
 *
 * 既存設定とのマージを標準動作とする。
 * - インポートファイルにだけある保護対象は追加する
 * - 両方にある保護対象は、保護範囲（self／recursive）をインポートファイルの値に揃える
 * - 既存設定にだけある保護対象は残す（マージでは削除しない）
 *
 * 保護範囲を recursive から self にする変更は保護の縮小になる。縮小を含むかどうかの判定と追加認証は、
 * 返却する currentRules・resultingRules を設定変更の判定（evaluateSettingsChange の IMPORT_SETTINGS）に渡して行う。
 *
 * 副作用のない純粋関数。chrome API・ストレージ・時刻・乱数に依存しない。
 */
import type { ImportRule } from '@/src/protection/evaluate-settings-change';
import type { ProtectionMode } from '@/src/schemas/enums';
import {
	createProtectedResourceKey,
	type ProtectedResource,
} from '@/src/schemas/protected-resource';
import type { ProtectionSettingsEntry } from '@/src/schemas/protection-settings-file';

/** 既存の保護対象の保護範囲を変える項目 */
type ProtectionModeUpdate = {
	/** 既存の保護対象の ID */
	readonly id: string;
	readonly accountId: string;
	readonly resourceId: string;
	readonly from: ProtectionMode;
	readonly to: ProtectionMode;
};

export type SettingsImportPlan = {
	/** 新しく登録する保護対象 */
	readonly additions: readonly ProtectionSettingsEntry[];
	/** 保護範囲を変更する既存の保護対象 */
	readonly modeUpdates: readonly ProtectionModeUpdate[];
	/** インポートファイルにあり、既存設定と同じ内容の保護対象の件数 */
	readonly unchangedCount: number;
	/** インポート前の保護ルール */
	readonly currentRules: readonly ImportRule[];
	/** インポートを適用した後の保護ルール */
	readonly resultingRules: readonly ImportRule[];
};

const toRule = (rule: ImportRule): ImportRule => ({
	accountId: rule.accountId,
	resourceType: rule.resourceType,
	resourceId: rule.resourceId,
	protectionMode: rule.protectionMode,
});

/** 既存の保護対象とインポートする保護対象から、マージの計画を作る */
export function planSettingsImport(
	current: readonly ProtectedResource[],
	imported: readonly ProtectionSettingsEntry[],
): SettingsImportPlan {
	const existing = new Map(
		current.map((resource) => [createProtectedResourceKey(resource), resource]),
	);
	const resulting = new Map(
		current.map((resource) => [createProtectedResourceKey(resource), toRule(resource)]),
	);
	const additions: ProtectionSettingsEntry[] = [];
	const modeUpdates: ProtectionModeUpdate[] = [];
	let unchangedCount = 0;

	for (const entry of imported) {
		const key = createProtectedResourceKey(entry);
		const found = existing.get(key);
		resulting.set(key, toRule(entry));
		if (found === undefined) {
			additions.push(entry);
		} else if (found.protectionMode === entry.protectionMode) {
			unchangedCount += 1;
		} else {
			modeUpdates.push({
				id: found.id,
				accountId: found.accountId,
				resourceId: found.resourceId,
				from: found.protectionMode,
				to: entry.protectionMode,
			});
		}
	}

	return {
		additions,
		modeUpdates,
		unchangedCount,
		currentRules: current.map(toRule),
		resultingRules: [...resulting.values()],
	};
}
