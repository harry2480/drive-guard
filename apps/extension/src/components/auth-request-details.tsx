import { useI18n } from '@/src/components/i18n-provider';
import type { MessageKey } from '@/src/i18n/messages';
import type { AuthRequestView } from '@/src/schemas/auth-request';
import type { OperationType } from '@/src/schemas/enums';
import type { ReactNode } from 'react';

/** 一覧に表示する対象リソースの上限。超えた分は件数だけ示し、画面が長くなりすぎないようにする */
export const MAX_LISTED_TARGETS = 50;

/** 復元が困難になる操作（要件 FR-012：完全削除では復元が困難になる旨を明示する） */
const IRREVERSIBLE_OPERATIONS: ReadonlySet<OperationType> = new Set([
	'PERMANENT_DELETE',
	'EMPTY_TRASH',
]);

export const isIrreversibleOperation = (operation: OperationType): boolean =>
	IRREVERSIBLE_OPERATIONS.has(operation);

type AuthRequestDetailsProps = {
	view: AuthRequestView;
	/** 見出しの id。フォームから aria-describedby で参照する */
	headingId: string;
};

/**
 * 追加認証画面に表示する操作内容（要件 FR-012・FR-007）。
 * 操作種別・対象・件数・アカウント・ドライブ・適用ルール・認証方式・影響を定義リストで示す。
 */
export function AuthRequestDetails({ view, headingId }: AuthRequestDetailsProps) {
	const { t } = useI18n();
	const listedTargets = view.targets.slice(0, MAX_LISTED_TARGETS);
	const hiddenCount = view.targets.length - listedTargets.length;

	return (
		<section aria-labelledby={headingId} className="flex flex-col gap-3">
			<h2 id={headingId} className="text-sm font-bold">
				{t('auth.details.title')}
			</h2>
			{isIrreversibleOperation(view.operation) && (
				<p
					role="note"
					className="flex items-start gap-1 rounded border border-red-700 bg-red-50 p-3 font-bold text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100"
				>
					<span aria-hidden="true">⚠</span>
					{t('auth.irreversible')}
				</p>
			)}
			{view.possiblyProtectedCount > 0 && (
				<p
					role="note"
					className="flex items-start gap-1 rounded border border-amber-700 bg-amber-50 p-3 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100"
				>
					<span aria-hidden="true">⚠</span>
					{t('auth.folderUnobservable')}
				</p>
			)}
			<dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
				<Field label={t('auth.field.operation')}>
					<strong>{t(`auth.operation.${view.operation}`)}</strong>
				</Field>
				<Field label={t('auth.field.targets')}>
					<ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
						{listedTargets.map((target) => (
							<li key={target.resourceId} className="break-all">
								{target.name}
								{target.protected && (
									<span className="ml-2 inline-flex items-center gap-0.5 rounded border border-amber-700 px-1 text-xs text-amber-900 dark:border-amber-400 dark:text-amber-200">
										<span aria-hidden="true">🔒</span>
										{t('auth.target.protected')}
									</span>
								)}
								{target.possiblyProtected && (
									<span className="ml-2 inline-flex items-center gap-0.5 rounded border border-amber-700 px-1 text-xs text-amber-900 dark:border-amber-400 dark:text-amber-200">
										<span aria-hidden="true">?</span>
										{t('auth.target.possiblyProtected')}
									</span>
								)}
							</li>
						))}
					</ul>
					{hiddenCount > 0 && <p>{t('auth.targets.more', { count: hiddenCount })}</p>}
				</Field>
				<Field label={t('auth.field.totalCount')}>
					{t('auth.count', { count: view.totalCount })}
				</Field>
				<Field label={t('auth.field.protectedCount')}>
					{t('auth.count', { count: view.protectedCount })}
				</Field>
				{view.possiblyProtectedCount > 0 && (
					<Field label={t('auth.field.possiblyProtectedCount')}>
						{t('auth.count', { count: view.possiblyProtectedCount })}
					</Field>
				)}
				<Field label={t('auth.field.account')}>
					<span className="break-all">{view.account.email ?? view.account.accountId}</span>
				</Field>
				<Field label={t('auth.field.drive')}>{driveLabel(view.drive, t)}</Field>
				<Field label={t('auth.field.rules')}>
					{view.rules.length === 0 && <p>{t('auth.rules.unknown')}</p>}
					<ul className="flex flex-col gap-0.5">
						{view.rules.map((rule) => (
							<li key={rule.ruleId} className="break-all">
								{t('auth.rule.item', {
									name: rule.displayName,
									basis: t(`auth.rule.${rule.basis}`),
									mode: t(`auth.rule.mode.${rule.protectionMode}`),
								})}
							</li>
						))}
					</ul>
				</Field>
				<Field label={t('auth.field.authMethod')}>{t(`auth.method.${view.authMethod}`)}</Field>
				<Field label={t('auth.field.impact')}>
					<p>{t(`auth.impact.${view.operation}`)}</p>
					{view.affectedProtectedResources.length > 0 && (
						<div className="mt-1">
							<p className="font-medium">{t('auth.affected.title')}</p>
							<ul className="list-inside list-disc">
								{view.affectedProtectedResources.map((resource) => (
									<li key={resource.resourceId} className="break-all">
										{resource.displayName}
									</li>
								))}
							</ul>
						</div>
					)}
				</Field>
			</dl>
		</section>
	);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<>
			<dt className="font-medium text-gray-700 dark:text-gray-300">{label}</dt>
			<dd className="min-w-0">{children}</dd>
		</>
	);
}

function driveLabel(
	drive: AuthRequestView['drive'],
	t: (key: MessageKey, params?: Record<string, string>) => string,
): string {
	if (drive.kind === 'SHARED_DRIVE') {
		return drive.name === null
			? t('auth.drive.SHARED_DRIVE_UNNAMED')
			: t('auth.drive.SHARED_DRIVE', { name: drive.name });
	}
	return t(`auth.drive.${drive.kind}`);
}
