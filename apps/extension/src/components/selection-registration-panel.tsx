import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { PROTECTION_MODE_KEYS, RESOURCE_TYPE_KEYS } from '@/src/components/protected-resource-list';
import { allowedProtectionModes } from '@/src/components/protected-resource-view-model';
import { SelectField } from '@/src/components/select-field';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import type { SelectionRegistrationGateway } from '@/src/operations/selection-registration-port';
import type {
	SelectionChoice,
	SelectionRegistrationResult,
	SelectionView,
	SelectionViewResource,
} from '@/src/operations/selection-registration-service';
import type { ProtectionMode, ResourceType } from '@/src/schemas/enums';
import { useState } from 'react';

type ReadyView = Extract<SelectionView, { status: 'READY' }>;

type PanelState =
	| { readonly status: 'idle' | 'loading' }
	| { readonly status: 'loaded'; readonly view: SelectionView }
	| { readonly status: 'registering'; readonly view: ReadyView }
	| {
			readonly status: 'done';
			readonly view: ReadyView;
			readonly results: readonly SelectionRegistrationResult[];
	  }
	| { readonly status: 'failed'; readonly code: ErrorCode };

/** 利用者が変更した選択。変更していない項目は既定値を使う */
type Choice = { readonly type?: ResourceType; readonly mode?: ProtectionMode };

type SelectionRegistrationPanelProps = {
	gateway: SelectionRegistrationGateway;
	logger: Pick<Logger, 'log'>;
};

/** 登録する種別。画面で確認できず利用者も選んでいない場合は null */
const typeOf = (
	resource: SelectionViewResource,
	choice: Choice | undefined,
): ResourceType | null => {
	if (resource.resourceType === 'shortcut') return null;
	return resource.typeConfirmed ? resource.resourceType : (choice?.type ?? null);
};

const modeOf = (type: ResourceType, choice: Choice | undefined): ProtectionMode => {
	const modes = allowedProtectionModes(type);
	return choice?.mode !== undefined && modes.includes(choice.mode) ? choice.mode : modes[0];
};

const canRegister = (resource: SelectionViewResource): boolean =>
	!resource.alreadyRegistered && resource.resourceType !== 'shortcut';

const nameOf = (resource: SelectionViewResource): string =>
	resource.name.trim() === '' ? resource.resourceId : resource.name;

/**
 * Google Drive で選択中のリソースを保護対象に登録する（要件 FR-002、10.3）。
 * 読み取った内容を確認し、フォルダは単体・階層を選んでから登録する。祖先フォルダの情報が不完全な場合はその旨を表示する。
 */
export function SelectionRegistrationPanel({ gateway, logger }: SelectionRegistrationPanelProps) {
	const { t } = useI18n();
	const [state, setState] = useState<PanelState>({ status: 'idle' });
	const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>({});

	const fail = (error: unknown) => {
		const { code } = normalizeError(error);
		setState({ status: 'failed', code });
		logger
			.log({
				level: 'WARN',
				category: 'CONFIG',
				event: 'popup.selection_registration_failed',
				message: '選択中のリソースの登録画面で処理に失敗しました',
				result: 'FAILURE',
				error,
				errorCode: code,
			})
			.catch((logError: unknown) => {
				console.error('[LOG_PERSIST_FAILED] 登録の失敗を記録できませんでした', { error, logError });
			});
	};

	const load = async () => {
		setChoices({});
		setState({ status: 'loading' });
		try {
			setState({ status: 'loaded', view: await gateway.load() });
		} catch (error) {
			fail(error);
		}
	};

	const register = async (view: ReadyView, selected: readonly SelectionChoice[]) => {
		setState({ status: 'registering', view });
		try {
			setState({ status: 'done', view, results: await gateway.register(selected) });
		} catch (error) {
			fail(error);
		}
	};

	return (
		<section aria-labelledby="selection-registration-title" className="flex flex-col gap-2">
			<h2 id="selection-registration-title" className="font-bold">
				{t('protected.selection.title')}
			</h2>
			{state.status === 'idle' && (
				<p className="text-gray-600 dark:text-gray-400">{t('protected.selection.description')}</p>
			)}
			<p role="status">
				{state.status === 'loading' && t('protected.selection.loading')}
				{state.status === 'registering' && t('protected.change.saving')}
			</p>
			{state.status === 'loaded' && state.view.status === 'UNAVAILABLE' && (
				<p role="alert" className="flex items-start gap-1 text-amber-900 dark:text-amber-200">
					<span aria-hidden="true">!</span>
					{t(`protected.selection.unavailable.${state.view.reason}`)}
				</p>
			)}
			{state.status === 'failed' && (
				<ErrorNotice code={state.code} detail={t('protected.selection.failed')} />
			)}
			{(state.status === 'loaded' || state.status === 'registering') &&
				state.view.status === 'READY' && (
					<SelectionForm
						view={state.view}
						choices={choices}
						busy={state.status === 'registering'}
						onChange={(resourceId, choice) =>
							setChoices((current) => ({
								...current,
								[resourceId]: { ...current[resourceId], ...choice },
							}))
						}
						onSubmit={register}
					/>
				)}
			{state.status === 'done' && <SelectionResults view={state.view} results={state.results} />}
			<div>
				<Button
					variant="secondary"
					onClick={() => void load()}
					disabled={state.status === 'loading' || state.status === 'registering'}
				>
					{t(state.status === 'idle' ? 'protected.selection.read' : 'protected.selection.reread')}
				</Button>
			</div>
		</section>
	);
}

type SelectionFormProps = {
	view: ReadyView;
	choices: Readonly<Record<string, Choice>>;
	busy: boolean;
	onChange: (resourceId: string, choice: Choice) => void;
	onSubmit: (view: ReadyView, choices: readonly SelectionChoice[]) => Promise<void>;
};

function SelectionForm({ view, choices, busy, onChange, onSubmit }: SelectionFormProps) {
	const { t } = useI18n();
	const registrable = view.resources.filter(canRegister);
	const selected = registrable.flatMap((resource): SelectionChoice[] => {
		const choice = choices[resource.resourceId];
		const resourceType = typeOf(resource, choice);
		return resourceType === null
			? []
			: [
					{
						resourceId: resource.resourceId,
						resourceType,
						protectionMode: modeOf(resourceType, choice),
					},
				];
	});
	const typeMissing = selected.length < registrable.length;

	return (
		<div className="flex flex-col gap-3">
			<p className="break-all">{t('protected.selection.account', { email: view.accountEmail })}</p>
			<ul className="flex flex-col gap-3">
				{view.resources.map((resource) => (
					<li
						key={resource.resourceId}
						className="flex flex-col gap-2 rounded border border-gray-400 p-2 dark:border-gray-500"
					>
						<ResourceChoice
							resource={resource}
							choice={choices[resource.resourceId]}
							busy={busy}
							onChange={(choice) => onChange(resource.resourceId, choice)}
						/>
					</li>
				))}
			</ul>
			{typeMissing && <p>{t('protected.selection.typeMissing')}</p>}
			{registrable.length > 0 && (
				<div>
					<Button onClick={() => void onSubmit(view, selected)} disabled={busy || typeMissing}>
						{t('protected.selection.submit', { count: selected.length })}
					</Button>
				</div>
			)}
		</div>
	);
}

type ResourceChoiceProps = {
	resource: SelectionViewResource;
	choice: Choice | undefined;
	busy: boolean;
	onChange: (choice: Choice) => void;
};

function ResourceChoice({ resource, choice, busy, onChange }: ResourceChoiceProps) {
	const { t } = useI18n();
	const type = typeOf(resource, choice);
	const name = nameOf(resource);
	const modes = type === null ? [] : allowedProtectionModes(type);
	return (
		<>
			<p className="font-medium break-all">{name}</p>
			{resource.resourceType === 'shortcut' && <p>{t('protected.selection.shortcut')}</p>}
			{resource.alreadyRegistered && <p>{t('protected.register.duplicate')}</p>}
			{canRegister(resource) && (
				<>
					{resource.typeConfirmed ? (
						type !== null && <p>{t(RESOURCE_TYPE_KEYS[type])}</p>
					) : (
						<SelectField<ResourceType | ''>
							label={t('protected.selection.typeOf', { name })}
							description={t('protected.selection.typeUnknown')}
							value={type ?? ''}
							disabled={busy}
							options={[
								{ value: '', label: t('protected.selection.typePlaceholder') },
								{ value: 'file', label: t('protected.type.file') },
								{ value: 'folder', label: t('protected.type.folder') },
							]}
							onChange={(value) => onChange({ type: value === '' ? undefined : value })}
						/>
					)}
					{type !== null && modes.length > 1 && (
						<SelectField<ProtectionMode>
							label={t('protected.selection.modeOf', { name })}
							value={modeOf(type, choice)}
							disabled={busy}
							options={modes.map((mode) => ({
								value: mode,
								label: t(PROTECTION_MODE_KEYS[mode]),
							}))}
							onChange={(mode) => onChange({ mode })}
						/>
					)}
					{resource.ancestors !== 'COMPLETE' && (
						<p className="flex items-start gap-1 text-amber-900 dark:text-amber-200">
							<span aria-hidden="true">!</span>
							{t(`protected.selection.ancestors.${resource.ancestors}`)}
						</p>
					)}
				</>
			)}
		</>
	);
}

function SelectionResults({
	view,
	results,
}: {
	view: ReadyView;
	results: readonly SelectionRegistrationResult[];
}) {
	const { t } = useI18n();
	const names = new Map(view.resources.map((resource) => [resource.resourceId, nameOf(resource)]));
	const failed = results.some((result) => result.status === 'FAILED');
	return (
		<ul role={failed ? 'alert' : 'status'} className="flex flex-col gap-1">
			{results.map((result) => (
				<li key={result.resourceId} className="break-all">
					{t(`protected.selection.result.${result.status}`, {
						name: names.get(result.resourceId) ?? result.resourceId,
					})}
				</li>
			))}
		</ul>
	);
}
