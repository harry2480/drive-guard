import { buildDriveResourceUrl } from '@/src/adapters/google-drive/drive-resource-url';
import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { PROTECTION_MODE_KEYS, RESOURCE_TYPE_KEYS } from '@/src/components/protected-resource-list';
import {
	allowedProtectionModes,
	detectProtectionIssues,
	type ProtectionIssue,
	resourceLabel,
} from '@/src/components/protected-resource-view-model';
import { SelectField } from '@/src/components/select-field';
import { StatusBadge } from '@/src/components/status-badge';
import { VerificationBadge } from '@/src/components/verification-badge';
import type { ProtectionMode } from '@/src/schemas/enums';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { formatTimestamp } from '@/src/utils/format-timestamp';
import { type ComponentProps, type ReactNode, useState } from 'react';

/** 保護判定に影響する状態ごとの表示の強さ。確認できない対象はエラー、それ以外は警告として示す */
const ISSUE_TONES: Record<ProtectionIssue, ComponentProps<typeof StatusBadge>['tone']> = {
	UNVERIFIED: 'warning',
	UNAVAILABLE: 'error',
	ANCESTORS_NOT_RECORDED: 'warning',
	ANCESTORS_INCOMPLETE: 'warning',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex flex-wrap gap-x-2">
			<dt className="font-bold">{label}</dt>
			<dd className="break-all">{children}</dd>
		</div>
	);
}

type ProtectedResourceDetailProps = {
	resource: ProtectedResource;
	accountLabel: string;
	busy: boolean;
	onBack: () => void;
	onChangeMode: (protectionMode: ProtectionMode) => void;
	onRemove: () => void;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

/**
 * 保護対象の詳細（UI-006、FR-020）。最終確認日時・保護判定に影響する状態・Google Drive で開くリンクを表示し、
 * 保護方式の変更と解除を行う。解除と保護範囲の縮小は追加認証を経て適用される（#47）。
 */
export function ProtectedResourceDetail({
	resource,
	accountLabel,
	busy,
	onBack,
	onChangeMode,
	onRemove,
	timeZone,
}: ProtectedResourceDetailProps) {
	const { locale, t } = useI18n();
	const modes = allowedProtectionModes(resource.resourceType);
	const [mode, setMode] = useState<ProtectionMode>(resource.protectionMode);
	const issues = detectProtectionIssues(resource);
	const time = (iso: string) => (
		<time dateTime={iso}>{formatTimestamp(iso, locale, timeZone)}</time>
	);
	const ancestorCount = resource.ancestorIds.length;

	return (
		<section aria-labelledby="protected-detail-title" className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-2">
				<h3 id="protected-detail-title" className="mr-auto font-bold">
					{t('protected.detail.title')}
				</h3>
				<Button variant="secondary" onClick={onBack}>
					{t('protected.detail.back')}
				</Button>
			</div>

			<dl className="flex flex-col gap-1">
				<Field label={t('protected.detail.name')}>{resourceLabel(resource)}</Field>
				<Field label={t('protected.detail.resourceId')}>
					<code className="font-mono select-all">{resource.resourceId}</code>
				</Field>
				<Field label={t('protected.detail.type')}>
					{t(RESOURCE_TYPE_KEYS[resource.resourceType])}
				</Field>
				<Field label={t('protected.detail.account')}>{accountLabel}</Field>
				<Field label={t('protected.detail.mode')}>
					{t(PROTECTION_MODE_KEYS[resource.protectionMode])}
				</Field>
				<Field label={t('protected.detail.status')}>
					<VerificationBadge status={resource.verificationStatus} />
				</Field>
				<Field label={t('protected.detail.lastVerified')}>
					{resource.lastVerifiedAt === null
						? t('protected.neverVerified')
						: time(resource.lastVerifiedAt)}
				</Field>
				<Field label={t('protected.detail.createdAt')}>{time(resource.createdAt)}</Field>
				<Field label={t('protected.detail.updatedAt')}>{time(resource.updatedAt)}</Field>
				<Field label={t('protected.detail.ancestors')}>
					{resource.ancestorsRecordedAt === null
						? t('protected.ancestors.notRecorded')
						: resource.ancestorsComplete
							? t('protected.ancestors.complete', { count: ancestorCount })
							: t('protected.ancestors.incomplete', { count: ancestorCount })}
				</Field>
			</dl>

			<div>
				<a
					href={buildDriveResourceUrl(resource.resourceType, resource.resourceId)}
					target="_blank"
					rel="noopener noreferrer"
					className="text-blue-700 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-300 dark:focus-visible:outline-blue-300"
				>
					{t('protected.detail.openInDrive')}
				</a>
			</div>

			<section aria-labelledby="protected-issues-title" className="flex flex-col gap-2">
				<h4 id="protected-issues-title" className="font-bold">
					{t('protected.issues.title')}
				</h4>
				{issues.length === 0 ? (
					<p>
						<StatusBadge tone="success" label={t('protected.issues.none')} />
					</p>
				) : (
					<ul className="flex flex-col gap-1">
						{issues.map((issue) => (
							<li key={issue}>
								<StatusBadge tone={ISSUE_TONES[issue]} label={t(`protected.issue.${issue}`)} />
							</li>
						))}
					</ul>
				)}
			</section>

			<section aria-labelledby="protected-mode-title" className="flex flex-col gap-2">
				<h4 id="protected-mode-title" className="font-bold">
					{t('protected.modeChange.title')}
				</h4>
				{modes.length === 1 ? (
					<p className="text-gray-600 dark:text-gray-400">{t('protected.modeChange.fixed')}</p>
				) : (
					<>
						<SelectField<ProtectionMode>
							label={t('protected.detail.mode')}
							description={t('protected.modeChange.reduceNote')}
							value={mode}
							options={modes.map((value) => ({ value, label: t(PROTECTION_MODE_KEYS[value]) }))}
							onChange={setMode}
							disabled={busy}
						/>
						<div>
							<Button
								variant="secondary"
								disabled={busy || mode === resource.protectionMode}
								onClick={() => onChangeMode(mode)}
							>
								{t('protected.modeChange.submit')}
							</Button>
						</div>
					</>
				)}
			</section>

			<section aria-labelledby="protected-remove-title" className="flex flex-col gap-2">
				<h4 id="protected-remove-title" className="font-bold">
					{t('protected.remove.title')}
				</h4>
				<p className="text-gray-600 dark:text-gray-400">{t('protected.remove.description')}</p>
				<div>
					<Button variant="danger" disabled={busy} onClick={onRemove}>
						{t('protected.remove.submit')}
					</Button>
				</div>
			</section>
		</section>
	);
}
