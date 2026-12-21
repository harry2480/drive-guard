import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import { ProtectedResourcesPage } from '@/src/components/protected-resources-page';
import { SetupAccountStep } from '@/src/components/setup-account-step';
import { SetupAuthMethodStep, SetupRecoveryCodesStep } from '@/src/components/setup-auth-steps';
import {
	SetupOverviewStep,
	SetupUnsupportedPathsStep,
} from '@/src/components/setup-explanation-steps';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import type { AuthSettingsService } from '@/src/operations/auth-settings-service';
import type {
	InitialSetupService,
	SetupSession,
	SetupStepFailureReason,
} from '@/src/operations/initial-setup-service';
import type {
	ProtectedResourceGateway,
	RequestProtectedResourceAuthorization,
} from '@/src/operations/protected-resource-gateway';
import { SETUP_STEPS, type SetupStep } from '@/src/storage/setup-progress-store';
import { useCallback, useEffect, useRef, useState } from 'react';

type PageState =
	| { readonly status: 'loading' }
	| { readonly status: 'failed'; readonly code: ErrorCode }
	| { readonly status: 'ready'; readonly session: SetupSession };

type StepFailure = { readonly reason: SetupStepFailureReason; readonly code: ErrorCode };

type InitialSetupPageProps = {
	/** セットアップの進行管理。テストではフェイクに差し替える */
	service: InitialSetupService;
	/** 認証方式の登録・リカバリーコードの発行（#56 の認証設定と同じ処理） */
	authSettings: Pick<
		AuthSettingsService,
		'getStatus' | 'registerPassword' | 'reissueRecoveryCodes'
	>;
	/** 初期保護対象の登録（#53 の保護対象管理画面と同じ処理） */
	protectedResources: ProtectedResourceGateway;
	requestAuthorization?: RequestProtectedResourceAuthorization;
	/** 画面での失敗を記録する共通 Logger */
	logger: Pick<Logger, 'log'>;
	timeZone?: string;
};

/** 画面の操作が想定外に失敗した場合の記録。記録の失敗はコンソールに残す */
const recordUiFailure = (logger: Pick<Logger, 'log'>, event: string, error: unknown) => {
	const { code } = normalizeError(error, { fallbackCode: 'UNKNOWN_ERROR' });
	logger
		.log({
			level: 'ERROR',
			category: 'SYSTEM',
			event,
			message: '初期セットアップ画面の操作を完了できませんでした',
			result: 'FAILURE',
			error,
			errorCode: code,
		})
		.catch((logError: unknown) => {
			console.error('[LOG_PERSIST_FAILED] 初期セットアップ画面の記録に失敗しました', {
				event,
				logError,
			});
		});
	return code;
};

/**
 * 初期セットアップ画面（UI-001、要件 FR-001、AC-082）。
 *
 * 8つの工程を順に表示し、工程ごとに InitialSetupService で完了条件を確認してから次へ進む。
 * セットアップが完了するまで保護機能は ACTIVE にならないことを常に表示する。
 * 中断した場合は進み具合が保存され、このページを開き直すか「続きから再開」で再開できる。
 */
export function InitialSetupPage({
	service,
	authSettings,
	protectedResources,
	requestAuthorization,
	logger,
	timeZone,
}: InitialSetupPageProps) {
	const { t } = useI18n();
	const [state, setState] = useState<PageState>({ status: 'loading' });
	const [attempt, setAttempt] = useState(0);
	const [pending, setPending] = useState(false);
	const [failure, setFailure] = useState<StepFailure | null>(null);
	const [interruptFailed, setInterruptFailed] = useState<ErrorCode | null>(null);
	const [justCompleted, setJustCompleted] = useState(false);
	/** 工程4で発行したリカバリーコード。工程5で表示した後に破棄する */
	const [issuedCodes, setIssuedCodes] = useState<readonly string[] | null>(null);
	/** 開始・再開の記録を重複させないため、同じ試行では open() を1回だけ呼ぶ */
	const opening = useRef<Promise<SetupSession> | null>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);

	useEffect(() => {
		let active = true;
		opening.current ??= service.open();
		opening.current.then(
			(session) => {
				if (active) setState({ status: 'ready', session });
			},
			(error: unknown) => {
				// 失敗はサービス側で記録済み。画面にはエラーコードを表示する
				if (active) {
					setState({
						status: 'failed',
						code: normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' }).code,
					});
				}
			},
		);
		return () => {
			active = false;
		};
	}, [service, attempt]);

	const reopen = () => {
		opening.current = null;
		setFailure(null);
		setInterruptFailed(null);
		setState({ status: 'loading' });
		setAttempt((current) => current + 1);
	};

	const currentStep =
		state.status === 'ready' && state.session.status === 'in_progress'
			? state.session.currentStep
			: null;

	// 工程が変わったら見出しに移動し、キーボード・スクリーンリーダー利用者が新しい工程の先頭から読めるようにする
	useEffect(() => {
		if (currentStep !== null) headingRef.current?.focus();
	}, [currentStep]);

	const completeStep = useCallback(
		async (step: SetupStep) => {
			setPending(true);
			setFailure(null);
			try {
				const result = await service.completeStep(step);
				if (result.ok) {
					setState({ status: 'ready', session: result.session });
					if (result.session.status === 'completed') setJustCompleted(true);
				} else {
					setFailure({ reason: result.reason, code: result.errorCode });
				}
			} catch (error) {
				setFailure({
					reason: 'CHECK_FAILED',
					code: recordUiFailure(logger, 'setup.ui_step_failed', error),
				});
			} finally {
				setPending(false);
			}
		},
		[service, logger],
	);

	const interrupt = async () => {
		setPending(true);
		setInterruptFailed(null);
		try {
			const session = await service.interrupt();
			setIssuedCodes(null);
			setFailure(null);
			setState({ status: 'ready', session });
		} catch (error) {
			// 失敗はサービス側で記録済み
			setInterruptFailed(normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' }).code);
		} finally {
			setPending(false);
		}
	};

	if (state.status === 'loading') {
		return (
			<p role="status" className="mt-6">
				{t('setup.loading')}
			</p>
		);
	}
	if (state.status === 'failed') {
		return (
			<div className="mt-6">
				<ErrorNotice code={state.code} detail={t('setup.loadFailed')}>
					<div>
						<Button variant="secondary" onClick={reopen}>
							{t('setup.retry')}
						</Button>
					</div>
				</ErrorNotice>
			</div>
		);
	}

	const { session } = state;
	if (session.status === 'completed') {
		return (
			<section aria-labelledby="setup-completed-title" className="mt-6 flex flex-col gap-2">
				<h2 id="setup-completed-title" className="flex items-center gap-1 font-bold">
					<span aria-hidden="true">✓</span>
					{t('setup.completed.title')}
				</h2>
				{justCompleted && <p role="status">{t('setup.done')}</p>}
				<p>{t('setup.completed.description')}</p>
			</section>
		);
	}
	if (session.status === 'interrupted') {
		return (
			<section aria-labelledby="setup-interrupted-title" className="mt-6 flex flex-col gap-2">
				<h2 id="setup-interrupted-title" className="flex items-center gap-1 font-bold">
					<span aria-hidden="true">!</span>
					{t('setup.interrupted.title')}
				</h2>
				<p>{t('setup.interrupted.description')}</p>
				<div>
					<Button onClick={reopen}>{t('setup.resume')}</Button>
				</div>
			</section>
		);
	}

	const step = session.currentStep;
	const current = SETUP_STEPS.indexOf(step) + 1;
	const next = () => void completeStep(step);

	const renderStep = () => {
		switch (step) {
			case 'OVERVIEW':
				return <SetupOverviewStep pending={pending} onNext={next} />;
			case 'UNSUPPORTED_PATHS':
				return <SetupUnsupportedPathsStep pending={pending} onNext={next} />;
			case 'ACCOUNT':
				return (
					<SetupAccountStep service={service} logger={logger} pending={pending} onNext={next} />
				);
			case 'AUTH_METHOD':
				return (
					<SetupAuthMethodStep
						service={authSettings}
						logger={logger}
						pending={pending}
						onCodesIssued={setIssuedCodes}
						onNext={next}
					/>
				);
			case 'RECOVERY_CODES':
				return (
					<SetupRecoveryCodesStep
						service={authSettings}
						logger={logger}
						pending={pending}
						codes={issuedCodes}
						onCodesIssued={setIssuedCodes}
						onNext={() => {
							// 控えたことを確認したら、表示用の平文を画面から破棄する
							setIssuedCodes(null);
							next();
						}}
					/>
				);
			case 'PROTECTED_RESOURCES':
				return (
					<div className="flex flex-col gap-3">
						<p>{t('setup.resources.description')}</p>
						<ProtectedResourcesPage
							gateway={protectedResources}
							logger={logger}
							{...(requestAuthorization === undefined ? {} : { requestAuthorization })}
							{...(timeZone === undefined ? {} : { timeZone })}
						/>
						<div>
							<Button onClick={next} disabled={pending}>
								{t('setup.next')}
							</Button>
						</div>
					</div>
				);
			case 'PROTECTION_CHECK':
			case 'LOG_CHECK':
				return (
					<div className="flex flex-col gap-3">
						<p>
							{t(
								step === 'PROTECTION_CHECK'
									? 'setup.protectionCheck.description'
									: 'setup.logCheck.description',
							)}
						</p>
						<div>
							<Button onClick={next} disabled={pending}>
								{t('setup.check.run')}
							</Button>
						</div>
					</div>
				);
		}
	};

	return (
		<div className="mt-4 flex flex-col gap-4">
			<p className="flex items-center gap-1 rounded border border-amber-700 bg-amber-50 p-2 text-amber-900 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100">
				<span aria-hidden="true">!</span>
				{t('setup.notActiveNotice')}
			</p>
			{session.resumed && <p role="status">{t('setup.resumed')}</p>}

			<nav aria-label={t('setup.progress.label')}>
				<ol className="flex flex-col gap-1">
					{SETUP_STEPS.map((item, index) => {
						const done = session.completedSteps.includes(item);
						const isCurrent = item === step;
						return (
							<li
								key={item}
								aria-current={isCurrent ? 'step' : undefined}
								className={`flex items-center gap-2 ${isCurrent ? 'font-bold' : ''}`}
							>
								<span aria-hidden="true">{done ? '✓' : `${index + 1}.`}</span>
								<span>{t(`setup.step.${item}`)}</span>
								<span className="sr-only">
									（{t(done ? 'setup.progress.done' : 'setup.progress.notDone')}）
								</span>
							</li>
						);
					})}
				</ol>
			</nav>

			<section aria-labelledby="setup-step-title" className="flex flex-col gap-3">
				<p className="text-xs text-gray-600 dark:text-gray-400">
					{t('setup.progress.current', { current, total: SETUP_STEPS.length })}
				</p>
				<h2 id="setup-step-title" ref={headingRef} tabIndex={-1} className="font-bold">
					{t(`setup.step.${step}`)}
				</h2>
				{renderStep()}
				<div aria-live="polite">
					{pending && <p role="status">{t('setup.processing')}</p>}
					{failure !== null && (
						<ErrorNotice code={failure.code} detail={t(`setup.failure.${failure.reason}`)} />
					)}
				</div>
			</section>

			<div className="flex flex-col gap-2 border-t border-gray-300 pt-3 dark:border-gray-700">
				<div>
					<Button variant="secondary" onClick={() => void interrupt()} disabled={pending}>
						{t('setup.interrupt')}
					</Button>
				</div>
				{interruptFailed !== null && (
					<ErrorNotice code={interruptFailed} detail={t('setup.interruptFailed')} />
				)}
			</div>
		</div>
	);
}
