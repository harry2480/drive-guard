import type { ProtectionMode, ResourceType } from '@/src/schemas/enums';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { ProtectedResource } from '@/src/schemas/protected-resource';

/**
 * 保護対象管理画面（UI-004〜006）の表示用の純粋関数。
 */

/**
 * 種別ごとに指定できる保護方式（要件 5.1）。先頭を既定値とする。
 * ファイルは指定ファイルのみ、共有ドライブは全所属リソースを保護する
 */
export function allowedProtectionModes(
	resourceType: ResourceType,
): readonly [ProtectionMode, ...ProtectionMode[]] {
	switch (resourceType) {
		case 'file':
			return ['self'];
		case 'drive':
			return ['recursive'];
		case 'folder':
			return ['recursive', 'self'];
	}
}

/** 一覧の絞り込み条件。'all' は絞り込まない */
export type ProtectedResourceFilter = {
	readonly keyword: string;
	readonly resourceType: ResourceType | 'all';
	readonly accountId: string | 'all';
	readonly protectionMode: ProtectionMode | 'all';
};

export const EMPTY_PROTECTED_RESOURCE_FILTER: ProtectedResourceFilter = {
	keyword: '',
	resourceType: 'all',
	accountId: 'all',
	protectionMode: 'all',
};

/**
 * 検索・絞り込み（FR-020）。キーワードは表示名・リソース ID・アカウントのメールアドレスを
 * 大文字小文字を区別せずに部分一致で検索する。結果は表示名（なければリソース ID）の順に並べる
 */
export function filterProtectedResources(
	resources: readonly ProtectedResource[],
	accounts: readonly GoogleAccount[],
	filter: ProtectedResourceFilter,
): ProtectedResource[] {
	const emails = new Map(accounts.map((account) => [account.id, account.email]));
	const keyword = filter.keyword.trim().toLowerCase();
	return resources
		.filter(
			(resource) =>
				(filter.resourceType === 'all' || resource.resourceType === filter.resourceType) &&
				(filter.accountId === 'all' || resource.accountId === filter.accountId) &&
				(filter.protectionMode === 'all' || resource.protectionMode === filter.protectionMode) &&
				(keyword === '' ||
					[resource.displayName, resource.resourceId, emails.get(resource.accountId) ?? '']
						.join('\n')
						.toLowerCase()
						.includes(keyword)),
		)
		.sort((a, b) => resourceLabel(a).localeCompare(resourceLabel(b)));
}

/** 表示名。URL 入力で名前を指定せずに登録した場合はリソース ID を使う */
export function resourceLabel(resource: ProtectedResource): string {
	return resource.displayName.trim() === '' ? resource.resourceId : resource.displayName;
}

/**
 * 保護判定に影響する状態（保護判定エラー、FR-020）。
 * - UNVERIFIED: Google Drive 上でまだ確認していない（URL 入力で登録した直後など）
 * - UNAVAILABLE: Google Drive 上で確認できなくなった（アクセス権の喪失・削除の可能性）。保護は残す（AC-014）
 * - ANCESTORS_NOT_RECORDED: 祖先フォルダの情報を記録していない
 * - ANCESTORS_INCOMPLETE: 祖先フォルダの情報がルートまで揃っていない
 * 祖先情報が揃っていないと、上位フォルダの削除で影響を判定できず判定不能として操作を止める場合がある
 */
export type ProtectionIssue =
	'UNVERIFIED' | 'UNAVAILABLE' | 'ANCESTORS_NOT_RECORDED' | 'ANCESTORS_INCOMPLETE';

export function detectProtectionIssues(resource: ProtectedResource): ProtectionIssue[] {
	const issues: ProtectionIssue[] = [];
	if (resource.verificationStatus === 'unknown') issues.push('UNVERIFIED');
	if (resource.verificationStatus === 'unavailable') issues.push('UNAVAILABLE');
	if (resource.ancestorsRecordedAt === null) {
		issues.push('ANCESTORS_NOT_RECORDED');
	} else if (!resource.ancestorsComplete) {
		issues.push('ANCESTORS_INCOMPLETE');
	}
	return issues;
}
