import { parseDriveResourceUrl } from '@/src/adapters/google-drive/drive-resource-url';
import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { PROTECTION_MODE_KEYS, RESOURCE_TYPE_KEYS } from '@/src/components/protected-resource-list';
import { allowedProtectionModes } from '@/src/components/protected-resource-view-model';
import { SelectField } from '@/src/components/select-field';
import { TextField } from '@/src/components/text-field';
import type { RegisterByUrlInput } from '@/src/operations/protected-resource-gateway';
import type { ProtectionMode, ResourceType } from '@/src/schemas/enums';
import type { GoogleAccount } from '@/src/schemas/google-account';
import { type FormEvent, useMemo, useState } from 'react';

type ProtectedResourceRegisterFormProps = {
	accounts: readonly GoogleAccount[];
	busy: boolean;
	onSubmit: (input: RegisterByUrlInput) => void;
	onCancel: () => void;
};

/** 候補に含まれる値ならそれを、含まれなければ候補の先頭（既定値）を使う */
const pick = <T,>(value: T | null, candidates: readonly [T, ...T[]]): T =>
	value !== null && candidates.includes(value) ? value : candidates[0];

/**
 * 保護対象の登録（UI-005、FR-002）。Google Drive の URL を入力して登録する。
 * URL からは画面で確認できないため「未確認」として登録され、Drive 上で表示された時点で確認と祖先記録が行われる。
 */
export function ProtectedResourceRegisterForm({
	accounts,
	busy,
	onSubmit,
	onCancel,
}: ProtectedResourceRegisterFormProps) {
	const { t } = useI18n();
	const [url, setUrl] = useState('');
	const [submitted, setSubmitted] = useState(false);
	const [selectedType, setSelectedType] = useState<ResourceType | null>(null);
	const [selectedMode, setSelectedMode] = useState<ProtectionMode | null>(null);
	const [selectedAccount, setSelectedAccount] = useState<string | null>(null);
	const [displayName, setDisplayName] = useState('');

	const parsed = useMemo(() => (url.trim() === '' ? null : parseDriveResourceUrl(url)), [url]);
	const typeCandidates = parsed?.ok === true ? parsed.resourceTypes : null;
	const resourceType = typeCandidates === null ? null : pick(selectedType, typeCandidates);
	const modeCandidates = resourceType === null ? null : allowedProtectionModes(resourceType);
	const protectionMode = modeCandidates === null ? null : pick(selectedMode, modeCandidates);
	const accountId =
		accounts.length === 0
			? null
			: pick(selectedAccount, accounts.map((account) => account.id) as [string, ...string[]]);
	const noAccounts = accounts.length === 0;

	const submit = (event: FormEvent) => {
		event.preventDefault();
		setSubmitted(true);
		if (
			parsed?.ok !== true ||
			resourceType === null ||
			protectionMode === null ||
			accountId === null
		) {
			return;
		}
		onSubmit({
			accountId,
			resourceType,
			resourceId: parsed.resourceId,
			protectionMode,
			displayName: displayName.trim(),
		});
	};

	const urlError =
		parsed !== null && !parsed.ok
			? t(`protected.register.urlError.${parsed.reason}`)
			: submitted && parsed === null
				? t('protected.register.urlError.INVALID_URL')
				: null;

	return (
		<section aria-labelledby="protected-register-title" className="flex flex-col gap-4">
			<div>
				<h3 id="protected-register-title" className="font-bold">
					{t('protected.register.title')}
				</h3>
				<p className="text-gray-600 dark:text-gray-400">{t('protected.register.description')}</p>
			</div>

			<p className="flex items-start gap-1 rounded border border-blue-700 bg-blue-50 p-3 text-blue-900 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-100">
				<span aria-hidden="true" className="font-bold">
					i
				</span>
				{t('protected.register.unverifiedNote')}
			</p>

			<form onSubmit={submit} noValidate className="flex max-w-2xl flex-col gap-3">
				<TextField
					label={t('protected.register.url')}
					description={t('protected.register.urlDescription')}
					value={url}
					onChange={setUrl}
				/>
				{urlError !== null && (
					<p role="alert" className="flex items-center gap-1 text-red-800 dark:text-red-300">
						<span aria-hidden="true">✕</span>
						{urlError}
					</p>
				)}
				{parsed?.ok === true && (
					<p className="text-xs break-all text-gray-600 dark:text-gray-400">
						{t('protected.register.resourceId', { id: parsed.resourceId })}
					</p>
				)}

				{typeCandidates !== null && resourceType !== null && (
					<SelectField<ResourceType>
						label={t('protected.register.type')}
						description={
							typeCandidates.length > 1 ? t('protected.register.typeDescription') : undefined
						}
						value={resourceType}
						options={typeCandidates.map((type) => ({
							value: type,
							label: t(RESOURCE_TYPE_KEYS[type]),
						}))}
						onChange={setSelectedType}
						disabled={typeCandidates.length === 1}
					/>
				)}
				{modeCandidates !== null && protectionMode !== null && (
					<SelectField<ProtectionMode>
						label={t('protected.register.mode')}
						value={protectionMode}
						options={modeCandidates.map((mode) => ({
							value: mode,
							label: t(PROTECTION_MODE_KEYS[mode]),
						}))}
						onChange={setSelectedMode}
						disabled={modeCandidates.length === 1}
					/>
				)}

				{noAccounts ? (
					<p role="alert" className="flex items-center gap-1 text-amber-900 dark:text-amber-200">
						<span aria-hidden="true">!</span>
						{t('protected.register.noAccounts')}
					</p>
				) : (
					accountId !== null && (
						<SelectField<string>
							label={t('protected.register.account')}
							description={t('protected.register.accountDescription')}
							value={accountId}
							options={accounts.map((account) => ({ value: account.id, label: account.email }))}
							onChange={setSelectedAccount}
						/>
					)
				)}

				<TextField
					label={t('protected.register.name')}
					description={t('protected.register.nameDescription')}
					value={displayName}
					onChange={setDisplayName}
				/>

				<div className="flex flex-wrap gap-2">
					<Button type="submit" disabled={busy || noAccounts}>
						{t('protected.register.submit')}
					</Button>
					<Button variant="secondary" onClick={onCancel} disabled={busy}>
						{t('protected.register.cancel')}
					</Button>
				</div>
			</form>
		</section>
	);
}
