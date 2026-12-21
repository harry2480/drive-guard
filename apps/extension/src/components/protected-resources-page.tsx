import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { ProtectedResourceDetail } from '@/src/components/protected-resource-detail';
import { ProtectedResourceList, useAccountLabel } from '@/src/components/protected-resource-list';
import { ProtectedResourceRegisterForm } from '@/src/components/protected-resource-register-form';
import { resourceLabel } from '@/src/components/protected-resource-view-model';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { LogInput, Logger } from '@/src/logging/logger';
import type {
	ProtectedResourceChangeOutcome,
	ProtectedResourceGateway,
	ProtectedResourceOverview,
	RegisterByUrlInput,
	RequestProtectedResourceAuthorization,
} from '@/src/operations/protected-resource-gateway';
import type { SettingsChangeAuthorization } from '@/src/operations/settings-change-gate';
import type { ProtectionMode } from '@/src/schemas/enums';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { useEffect, useState } from 'react';

/** 画面のログイベント名。変更そのものの結果は変更処理（#47）が記録する */
export const PROTECTED_RESOURCE_UI_EVENTS = {
	loadFailed: 'protected_resource_ui.load_failed',
	changeFailed: 'protected_resource_ui.change_failed',
	authNotCompleted: 'protected_resource_ui.auth_not_completed',
} as const;

/** 画面での記録。ログの保存先自体が使えない場合があるため、記録の失敗はコンソールに残す */
const recordSafely = (logger: Pick<Logger, 'log'>, input: LogInput) => {
	logger.log(input).catch((logError: unknown) => {
		console.error('[LOG_PERSIST_FAILED] 保護対象管理画面の記録に失敗しました', {
			event: input.event,
			logError,
		});
	});
};

type View =
	| { readonly kind: 'list' }
	| { readonly kind: 'register' }
	| { readonly kind: 'detail'; readonly id: string };

type Feedback =
	| { readonly kind: 'status'; readonly text: string }
	| { readonly kind: 'error'; readonly code: ErrorCode; readonly text: string }
	| { readonly kind: 'duplicate'; readonly existing: ProtectedResource };

type LoadState =
	| { readonly status: 'loading' }
	| { readonly status: 'ready'; readonly overview: ProtectedResourceOverview }
	| { readonly status: 'failed' };

type ProtectedResourcesPageProps = {
	/** データ取得・変更処理。テストではフェイクに差し替える */
	gateway: ProtectedResourceGateway;
	/** 画面での失敗を記録する共通 Logger */
	logger: Pick<Logger, 'log'>;
	/**
	 * 保護を弱める変更（解除・階層から単体への変更）の追加認証（UI-007）。
	 * 指定しない場合は追加認証を開始できないため、それらの変更は適用しない
	 */
	requestAuthorization?: RequestProtectedResourceAuthorization;
	/** 表示に使うタイムゾーン。省略時はブラウザのローカルタイムゾーン */
	timeZone?: string;
};

/**
 * 保護対象管理画面（UI-004〜006、要件 FR-020）。一覧・登録・詳細を切り替えて表示する。
 *
 * 変更は gateway を通して保護対象の変更処理に委ねる。解除と保護範囲の縮小は、変更処理が
 * 追加認証を求めた場合（auth_required）だけ requestAuthorization で認証し、得た認証許可を付けて再度依頼する。
 * 認証できなかった・失敗した場合は変更されていないことを示す（Fail Closed）。
 */
export function ProtectedResourcesPage({
	gateway,
	logger,
	requestAuthorization,
	timeZone,
}: ProtectedResourcesPageProps) {
	const { t } = useI18n();
	const [load, setLoad] = useState<LoadState>({ status: 'loading' });
	const [reloadCount, setReloadCount] = useState(0);
	const [view, setView] = useState<View>({ kind: 'list' });
	const [feedback, setFeedback] = useState<Feedback | null>(null);
	const [busy, setBusy] = useState(false);

	const record = (input: LogInput) => recordSafely(logger, input);

	useEffect(() => {
		let active = true;
		gateway.load().then(
			(overview) => {
				if (active) setLoad({ status: 'ready', overview });
			},
			(error: unknown) => {
				if (active) setLoad({ status: 'failed' });
				recordSafely(logger, {
					level: 'ERROR',
					category: 'CONFIG',
					event: PROTECTED_RESOURCE_UI_EVENTS.loadFailed,
					message: '保護対象一覧の取得に失敗しました',
					result: 'FAILURE',
					error,
					errorCode: 'STORAGE_READ_FAILED',
				});
			},
		);
		return () => {
			active = false;
		};
	}, [gateway, logger, reloadCount]);

	const reload = () => setReloadCount((count) => count + 1);

	/**
	 * 変更を依頼し、追加認証が必要と返された場合は認証してから認証許可を付けて再度依頼する。
	 * 変更を適用できなかった場合は理由を表示して null を返す
	 */
	const runChange = async (
		target: ProtectedResource | null,
		attempt: (
			authorization: SettingsChangeAuthorization | null,
		) => Promise<ProtectedResourceChangeOutcome>,
	): Promise<ProtectedResourceChangeOutcome | null> => {
		setBusy(true);
		setFeedback({ kind: 'status', text: t('protected.change.saving') });
		try {
			const first = await attempt(null);
			if (first.status !== 'auth_required') {
				return first;
			}
			if (requestAuthorization === undefined || target === null) {
				setFeedback({ kind: 'status', text: t('protected.change.authUnavailable') });
				record({
					level: 'WARN',
					category: 'CONFIG',
					event: PROTECTED_RESOURCE_UI_EVENTS.authNotCompleted,
					message: '追加認証を開始できないため保護設定を変更しませんでした',
					result: 'CANCELLED',
					accountId: first.scope.accountId,
					resourceIds: first.scope.resourceIds,
					context: { operationType: first.operationType, reason: 'unavailable' },
				});
				return null;
			}
			setFeedback({ kind: 'status', text: t('protected.change.authRequired') });
			const authorization = await requestAuthorization({
				operationType: first.operationType,
				scope: first.scope,
				resource: target,
			});
			if (authorization === null) {
				setFeedback({ kind: 'status', text: t('protected.change.authCancelled') });
				record({
					level: 'INFO',
					category: 'CONFIG',
					event: PROTECTED_RESOURCE_UI_EVENTS.authNotCompleted,
					message: '追加認証が完了しなかったため保護設定を変更しませんでした',
					result: 'CANCELLED',
					accountId: first.scope.accountId,
					resourceIds: first.scope.resourceIds,
					context: { operationType: first.operationType, reason: 'cancelled' },
				});
				return null;
			}
			const second = await attempt(authorization);
			if (second.status === 'auth_required') {
				// 認証許可を付けても認証を求められた場合は適用されていない
				setFeedback({ kind: 'status', text: t('protected.change.authCancelled') });
				return null;
			}
			return second;
		} catch (error) {
			const { code } = normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' });
			setFeedback({ kind: 'error', code, text: t('protected.change.failed') });
			record({
				level: 'ERROR',
				category: 'CONFIG',
				event: PROTECTED_RESOURCE_UI_EVENTS.changeFailed,
				message: '保護設定の変更に失敗しました',
				result: 'FAILURE',
				error,
				errorCode: code,
				...(target === null
					? {}
					: { accountId: target.accountId, resourceIds: [target.resourceId] }),
			});
			return null;
		} finally {
			setBusy(false);
		}
	};

	/** 登録・変更・解除に共通する失敗結果の表示。処理した場合は true */
	const showFailure = (outcome: ProtectedResourceChangeOutcome): boolean => {
		switch (outcome.status) {
			case 'rejected':
				setFeedback({
					kind: 'error',
					code: outcome.errorCode,
					text: t('protected.change.rejected'),
				});
				return true;
			case 'not_found':
				setFeedback({ kind: 'status', text: t('protected.change.notFound') });
				setView({ kind: 'list' });
				reload();
				return true;
			case 'duplicate':
				setFeedback({ kind: 'duplicate', existing: outcome.existing });
				reload();
				return true;
			default:
				return false;
		}
	};

	const register = async (input: RegisterByUrlInput) => {
		// 登録は保護を弱めないため追加認証を求めない（求められた場合は適用しない）
		const outcome = await runChange(null, () => gateway.register(input));
		if (outcome === null || showFailure(outcome)) return;
		if (outcome.status === 'registered') {
			setFeedback({
				kind: 'status',
				text: t('protected.register.registered', { name: resourceLabel(outcome.resource) }),
			});
			setView({ kind: 'detail', id: outcome.resource.id });
			reload();
		}
	};

	const changeMode = async (resource: ProtectedResource, protectionMode: ProtectionMode) => {
		const outcome = await runChange(resource, (authorization) =>
			gateway.changeProtectionMode(resource.id, protectionMode, authorization),
		);
		if (outcome === null || showFailure(outcome)) return;
		if (outcome.status === 'updated') {
			setFeedback({ kind: 'status', text: t('protected.modeChange.updated') });
			reload();
		}
	};

	const remove = async (resource: ProtectedResource) => {
		const outcome = await runChange(resource, (authorization) =>
			gateway.remove(resource.id, authorization),
		);
		if (outcome === null || showFailure(outcome)) return;
		if (outcome.status === 'removed') {
			setFeedback({
				kind: 'status',
				text: t('protected.remove.removed', { name: resourceLabel(outcome.resource) }),
			});
			setView({ kind: 'list' });
			reload();
		}
	};

	const show = (next: View) => {
		setFeedback(null);
		setView(next);
	};

	return (
		<section aria-labelledby="protected-resources-title" className="mt-4 flex flex-col gap-4">
			<div>
				<h2 id="protected-resources-title" className="font-bold">
					{t('protected.title')}
				</h2>
				<p className="text-gray-600 dark:text-gray-400">{t('protected.description')}</p>
			</div>

			<p role="status" className="min-h-5">
				{load.status === 'loading' && t('protected.loading')}
				{feedback?.kind === 'status' && feedback.text}
			</p>

			{feedback?.kind === 'error' && <ErrorNotice code={feedback.code} detail={feedback.text} />}
			{feedback?.kind === 'duplicate' && (
				<div
					role="alert"
					className="flex flex-col gap-2 rounded border border-amber-700 bg-amber-50 p-3 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100"
				>
					<p className="flex items-center gap-1">
						<span aria-hidden="true" className="font-bold">
							!
						</span>
						{t('protected.register.duplicate')}
					</p>
					<div>
						<Button
							variant="secondary"
							onClick={() => show({ kind: 'detail', id: feedback.existing.id })}
						>
							{t('protected.register.showExisting')}
						</Button>
					</div>
				</div>
			)}

			{load.status === 'failed' && (
				<ErrorNotice code="STORAGE_READ_FAILED" detail={t('protected.loadFailed')}>
					<div>
						<Button variant="secondary" onClick={reload}>
							{t('protected.retry')}
						</Button>
					</div>
				</ErrorNotice>
			)}

			{load.status === 'ready' && (
				<PageBody
					overview={load.overview}
					view={view}
					busy={busy}
					timeZone={timeZone}
					onShow={show}
					onRegister={(input) => void register(input)}
					onChangeMode={(resource, mode) => void changeMode(resource, mode)}
					onRemove={(resource) => void remove(resource)}
				/>
			)}
		</section>
	);
}

type PageBodyProps = {
	overview: ProtectedResourceOverview;
	view: View;
	busy: boolean;
	timeZone?: string;
	onShow: (view: View) => void;
	onRegister: (input: RegisterByUrlInput) => void;
	onChangeMode: (resource: ProtectedResource, mode: ProtectionMode) => void;
	onRemove: (resource: ProtectedResource) => void;
};

function PageBody({
	overview,
	view,
	busy,
	timeZone,
	onShow,
	onRegister,
	onChangeMode,
	onRemove,
}: PageBodyProps) {
	const accountLabel = useAccountLabel(overview);
	const toList = () => onShow({ kind: 'list' });

	if (view.kind === 'register') {
		return (
			<ProtectedResourceRegisterForm
				accounts={overview.accounts}
				busy={busy}
				onSubmit={onRegister}
				onCancel={toList}
			/>
		);
	}
	if (view.kind === 'detail') {
		const resource = overview.resources.find((candidate) => candidate.id === view.id);
		if (resource !== undefined) {
			return (
				<ProtectedResourceDetail
					// 変更後に保護方式の選択を保存済みの値へ戻す
					key={`${resource.id}:${resource.updatedAt}`}
					resource={resource}
					accountLabel={accountLabel(resource.accountId)}
					busy={busy}
					timeZone={timeZone}
					onBack={toList}
					onChangeMode={(mode) => onChangeMode(resource, mode)}
					onRemove={() => onRemove(resource)}
				/>
			);
		}
	}
	return (
		<ProtectedResourceList
			overview={overview}
			timeZone={timeZone}
			onSelect={(resource) => onShow({ kind: 'detail', id: resource.id })}
			onAdd={() => onShow({ kind: 'register' })}
		/>
	);
}
