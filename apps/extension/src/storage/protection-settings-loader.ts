import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { TraceContext } from '@/src/logging/trace-context';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import type { DataStore } from '@/src/storage/data-store';
import type { SettingsStore } from '@/src/storage/settings-store';

/**
 * 保護設定の読み込み結果（要件 12.10）。
 * `unreadable` の場合、呼び出し側は検知可能な削除操作を遮断する（Fail Closed）。
 * 空の保護対象一覧（`loaded` で resources が空）と読み込み不能を区別するため、例外ではなく結果で返す。
 */
export type ProtectionSettingsLoadResult =
	| {
			readonly status: 'loaded';
			readonly revision: number;
			readonly resources: readonly ProtectedResource[];
	  }
	| { readonly status: 'unreadable'; readonly errorCode: ErrorCode };

export type ProtectionSettingsLoaderDependencies = {
	readonly settingsStore: SettingsStore;
	readonly dataStore: DataStore;
};

/**
 * アカウントの保護設定（保護ルールのリビジョンと保護対象）を読み込む。
 * 失敗の詳細は各ストアのストレージログに記録済みのため、ここではエラーコードを返す。
 */
export async function loadProtectionSettings(
	deps: ProtectionSettingsLoaderDependencies,
	accountId: string,
	trace?: TraceContext | null,
): Promise<ProtectionSettingsLoadResult> {
	try {
		const revision = await deps.settingsStore.loadProtectionRevision(trace);
		const resources = await deps.dataStore.getByIndex(
			'protectedResources',
			'accountId',
			accountId,
			trace,
		);
		return { status: 'loaded', revision, resources };
	} catch (error) {
		return {
			status: 'unreadable',
			errorCode: normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' }).code,
		};
	}
}
