import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import {
	EMPTY_PROTECTED_RESOURCE_FILTER,
	filterProtectedResources,
	type ProtectedResourceFilter,
	resourceLabel,
} from '@/src/components/protected-resource-view-model';
import { SelectField } from '@/src/components/select-field';
import { TextField } from '@/src/components/text-field';
import { VerificationBadge } from '@/src/components/verification-badge';
import type { MessageKey } from '@/src/i18n/messages';
import type { ProtectedResourceOverview } from '@/src/operations/protected-resource-gateway';
import {
	PROTECTION_MODES,
	type ProtectionMode,
	RESOURCE_TYPES,
	type ResourceType,
} from '@/src/schemas/enums';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import { useMemo, useState } from 'react';

export const RESOURCE_TYPE_KEYS: Record<ResourceType, MessageKey> = {
	file: 'protected.type.file',
	folder: 'protected.type.folder',
	drive: 'protected.type.drive',
};

export const PROTECTION_MODE_KEYS: Record<ProtectionMode, MessageKey> = {
	self: 'protected.mode.self',
	recursive: 'protected.mode.recursive',
};

/** アカウント ID を表示用のメールアドレスに変換する。識別済みでないアカウントは ID を添えて示す */
export function useAccountLabel(overview: ProtectedResourceOverview) {
	const { t } = useI18n();
	const emails = useMemo(
		() => new Map(overview.accounts.map((account) => [account.id, account.email])),
		[overview.accounts],
	);
	return (accountId: string) =>
		emails.get(accountId) ?? t('protected.unknownAccount', { id: accountId });
}

type ProtectedResourceListProps = {
	overview: ProtectedResourceOverview;
	onSelect: (resource: ProtectedResource) => void;
	onAdd: () => void;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

/** 保護対象一覧（UI-004、FR-020）。検索と種別・アカウント・保護方式による絞り込みができる */
export function ProtectedResourceList({
	overview,
	onSelect,
	onAdd,
	timeZone,
}: ProtectedResourceListProps) {
	const { locale, t } = useI18n();
	const [filter, setFilter] = useState<ProtectedResourceFilter>(EMPTY_PROTECTED_RESOURCE_FILTER);
	const accountLabel = useAccountLabel(overview);
	const shown = useMemo(
		() => filterProtectedResources(overview.resources, overview.accounts, filter),
		[overview, filter],
	);
	const update = (patch: Partial<ProtectedResourceFilter>) =>
		setFilter((current) => ({ ...current, ...patch }));
	const any = { value: 'all', label: t('protected.filter.any') } as const;
	const total = overview.resources.length;

	return (
		<div className="flex flex-col gap-4">
			<div>
				<Button onClick={onAdd}>{t('protected.add')}</Button>
			</div>

			<section
				aria-labelledby="protected-filter-title"
				className="flex flex-col gap-3 rounded border border-gray-300 p-3 dark:border-gray-700"
			>
				<h3 id="protected-filter-title" className="font-bold">
					{t('protected.filter.title')}
				</h3>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<TextField
						type="search"
						label={t('protected.filter.keyword')}
						description={t('protected.filter.keywordDescription')}
						value={filter.keyword}
						onChange={(keyword) => update({ keyword })}
					/>
					<SelectField<ResourceType | 'all'>
						label={t('protected.filter.type')}
						value={filter.resourceType}
						options={[
							any,
							...RESOURCE_TYPES.map((type) => ({
								value: type,
								label: t(RESOURCE_TYPE_KEYS[type]),
							})),
						]}
						onChange={(resourceType) => update({ resourceType })}
					/>
					<SelectField<string>
						label={t('protected.filter.account')}
						value={filter.accountId}
						options={[
							any,
							...overview.accounts.map((account) => ({ value: account.id, label: account.email })),
						]}
						onChange={(accountId) => update({ accountId })}
					/>
					<SelectField<ProtectionMode | 'all'>
						label={t('protected.filter.mode')}
						value={filter.protectionMode}
						options={[
							any,
							...PROTECTION_MODES.map((mode) => ({
								value: mode,
								label: t(PROTECTION_MODE_KEYS[mode]),
							})),
						]}
						onChange={(protectionMode) => update({ protectionMode })}
					/>
				</div>
				<div>
					<Button variant="secondary" onClick={() => setFilter(EMPTY_PROTECTED_RESOURCE_FILTER)}>
						{t('protected.filter.clear')}
					</Button>
				</div>
			</section>

			<p role="status" className="min-h-5">
				{total === 0
					? t('protected.empty')
					: shown.length === 0
						? t('protected.noMatch')
						: t('protected.count', { count: shown.length, total })}
			</p>

			{shown.length > 0 && (
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-xs">
						<caption className="sr-only">{t('protected.table.caption')}</caption>
						<thead>
							<tr className="border-b border-gray-400 dark:border-gray-600">
								{(
									['name', 'type', 'account', 'mode', 'status', 'lastVerified', 'detail'] as const
								).map((column) => (
									<th key={column} scope="col" className="px-2 py-1 font-bold whitespace-nowrap">
										{t(`protected.column.${column}`)}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{shown.map((resource) => {
								const name = resourceLabel(resource);
								return (
									<tr
										key={resource.id}
										className="border-b border-gray-200 align-top dark:border-gray-800"
									>
										<th scope="row" className="px-2 py-1 font-normal break-all">
											{name}
										</th>
										<td className="px-2 py-1">{t(RESOURCE_TYPE_KEYS[resource.resourceType])}</td>
										<td className="px-2 py-1 break-all">{accountLabel(resource.accountId)}</td>
										<td className="px-2 py-1">
											{t(PROTECTION_MODE_KEYS[resource.protectionMode])}
										</td>
										<td className="px-2 py-1">
											<VerificationBadge status={resource.verificationStatus} />
										</td>
										<td className="px-2 py-1 whitespace-nowrap">
											{resource.lastVerifiedAt === null ? (
												t('protected.neverVerified')
											) : (
												<time dateTime={resource.lastVerifiedAt}>
													{formatTimestamp(resource.lastVerifiedAt, locale, timeZone)}
												</time>
											)}
										</td>
										<td className="px-2 py-1">
											<Button
												variant="secondary"
												aria-label={t('protected.detail.openLabel', { name })}
												onClick={() => onSelect(resource)}
											>
												{t('protected.detail.open')}
											</Button>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}
