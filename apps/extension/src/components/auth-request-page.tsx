import { AuthRequestDetails } from '@/src/components/auth-request-details';
import { Button } from '@/src/components/button';
import { ErrorNotice } from '@/src/components/error-notice';
import { useI18n } from '@/src/components/i18n-provider';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { MessageKey } from '@/src/i18n/messages';
import type { Logger, LogInput } from '@/src/logging/logger';
import type { AuthRequestGateway } from '@/src/operations/auth-request-gateway';
import {
	type AuthCancelReason,
	type AuthRequestView,
	AuthRequestViewSchema,
	type AuthSubmitResult,
	AuthSubmitResultSchema,
} from '@/src/schemas/auth-request';
import type { ResultType } from '@/src/schemas/enums';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';

/** 閉じる操作・キー操作を監視する対象。本番は window */
type AuthPageEventTarget = Pick<Window, 'addEventListener' | 'removeEventListener'>;

type AuthRequestPageProps = {
	/** 認証要求の取得・認証・キャンセルの窓口。テストではフェイクに差し替える */
	gateway: AuthRequestGateway;
	/** 画面での処理結果を記録する共通 Logger。パスワードは渡さない */
	logger: Pick<Logger, 'log'>;
	/** 画面を閉じる。本番では window.close */
	onClose: () => void;
	/** 画面を閉じたこと（pagehide）と Esc キーを監視する対象。省略時は window */
	eventTarget?: AuthPageEventTarget;
};

type LoadState =
	{ status: 'loading' } | { status: 'failed' } | { status: 'ready'; view: AuthRequestView };

/** 認証画面の終了状態。いずれも以降の認証・キャンセルを受け付けない */
type Outcome = 'AUTHORIZED' | 'CANCELLED' | 'EXPIRED';

/** 認証を試みた結果、フォームの下に表示する内容 */
type Feedback =
	| { kind: 'required' }
	| { kind: 'failed' }
	| { kind: 'notRegistered' }
	| { kind: 'rateLimited'; seconds: number }
	| { kind: 'error'; code: ErrorCode };

const OUTCOME_MESSAGES: Record<Outcome, MessageKey> = {
	AUTHORIZED: 'auth.result.authorized',
	CANCELLED: 'auth.result.cancelled',
	EXPIRED: 'auth.result.expired',
};

const SUBMIT_LOG_RESULTS: Record<AuthSubmitResult['status'], Exclude<ResultType, 'STARTED'>> = {
	AUTHORIZED: 'SUCCESS',
	FAILED: 'FAILURE',
	RATE_LIMITED: 'BLOCKED',
	EXPIRED: 'FAILURE',
	ERROR: 'FAILURE',
};

/**
 * 追加認証画面（UI-007、要件 FR-012）。
 *
 * - 拡張機能ページとして表示し、Google Drive ページの DOM では認証情報を入力させない
 * - 操作内容を確認したうえで削除専用パスワードで認証する。WebAuthn（#44）は保留中のため扱わない
 * - キャンセルボタン・Esc キー・画面を閉じる操作は、いずれもキャンセルとして扱う（AC-021・AC-038）
 * - 認証要求・認証結果は Zod で検証し、検証できない場合は操作を許可しない（Fail Closed）
 */
export function AuthRequestPage({ gateway, logger, onClose, eventTarget }: AuthRequestPageProps) {
	const { t } = useI18n();
	const [load, setLoad] = useState<LoadState>({ status: 'loading' });
	const [outcome, setOutcome] = useState<Outcome | null>(null);
	const [password, setPassword] = useState('');
	const [submitting, setSubmitting] = useState(false);
	const [locked, setLocked] = useState(false);
	const [feedback, setFeedback] = useState<Feedback | null>(null);

	// 終了済みかどうかは閉じる操作のハンドラーからも参照するため、state とは別に同期的に持つ
	const finishedRef = useRef(false);
	const viewRef = useRef<AuthRequestView | null>(null);
	const passwordRef = useRef<HTMLInputElement>(null);
	const outcomeRef = useRef<HTMLParagraphElement>(null);
	const loadFailedRef = useRef<HTMLDivElement>(null);

	const detailsHeadingId = useId();
	const passwordDescriptionId = useId();
	const feedbackId = useId();

	const record = useCallback(
		(input: Omit<LogInput, 'category'>) => {
			const view = viewRef.current;
			logger
				.log({
					category: 'AUTH',
					operation: view?.operation ?? null,
					accountId: view?.account.accountId ?? null,
					resourceIds: view?.targets.map((target) => target.resourceId) ?? [],
					...input,
				})
				.catch((logError: unknown) => {
					// ログの保存先が使えない場合があるため、記録の失敗はコンソールに残す
					console.error('[LOG_PERSIST_FAILED] 追加認証画面のログを記録できませんでした', {
						event: input.event,
						logError,
					});
				});
		},
		[logger],
	);

	// 認証要求を取得する
	useEffect(() => {
		let active = true;
		gateway.load().then(
			(raw) => {
				if (!active) return;
				const parsed = AuthRequestViewSchema.safeParse(raw);
				if (parsed.success) {
					viewRef.current = parsed.data;
					setLoad({ status: 'ready', view: parsed.data });
					return;
				}
				setLoad({ status: 'failed' });
				record({
					level: 'ERROR',
					event: 'auth.screen_load_invalid',
					message: 'The authentication request failed validation',
					result: 'FAILURE',
					errorCode: 'AUTH_VERIFICATION_FAILED',
				});
			},
			(error: unknown) => {
				if (!active) return;
				setLoad({ status: 'failed' });
				record({
					level: 'ERROR',
					event: 'auth.screen_load_failed',
					message: 'Failed to load the authentication request',
					result: 'FAILURE',
					error,
					errorCode: 'AUTH_VERIFICATION_FAILED',
				});
			},
		);
		return () => {
			active = false;
		};
	}, [gateway, record]);

	const cancel = useCallback(
		(reason: AuthCancelReason) => {
			if (finishedRef.current) return;
			finishedRef.current = true;
			record({
				level: 'INFO',
				event: 'auth.screen_cancelled',
				message:
					reason === 'WINDOW_CLOSED'
						? 'The authentication page was closed and treated as cancellation'
						: 'The user cancelled the authentication',
				result: 'CANCELLED',
				errorCode: 'AUTH_CANCELLED',
			});
			if (reason === 'USER_CANCELLED') setOutcome('CANCELLED');
			// 通知に失敗しても認証許可は発行されていないため、操作は実行されない
			gateway
				.cancel(reason)
				.catch((error: unknown) => {
					record({
						level: 'ERROR',
						event: 'auth.screen_cancel_failed',
						message: 'Failed to notify the cancellation',
						result: 'FAILURE',
						error,
						errorCode: 'AUTH_CANCELLED',
					});
				})
				.finally(() => {
					// 通知を送り終えてから閉じる。画面を閉じた契機（WINDOW_CLOSED）では閉じ直さない
					if (reason === 'USER_CANCELLED') onClose();
				});
		},
		[gateway, onClose, record],
	);

	// 画面を閉じた場合・Esc キーはキャンセルとして扱う（要件 FR-012、AC-021・AC-038）
	useEffect(() => {
		const target = eventTarget ?? window;
		const handlePageHide = () => cancel('WINDOW_CLOSED');
		const handleKeyDown = (event: Event) => {
			if (event instanceof KeyboardEvent && event.key === 'Escape' && !event.isComposing) {
				event.preventDefault();
				cancel('USER_CANCELLED');
			}
		};
		target.addEventListener('pagehide', handlePageHide);
		target.addEventListener('keydown', handleKeyDown);
		return () => {
			target.removeEventListener('pagehide', handlePageHide);
			target.removeEventListener('keydown', handleKeyDown);
		};
	}, [eventTarget, cancel]);

	// 待機時間が過ぎたら再び認証できるようにする（要件 FR-016）
	useEffect(() => {
		if (!locked || feedback?.kind !== 'rateLimited') return;
		const timer = setTimeout(() => setLocked(false), feedback.seconds * 1000);
		return () => clearTimeout(timer);
	}, [locked, feedback]);

	// フォーカス管理：表示内容が切り替わったら、次に操作・確認すべき要素へ移す
	useEffect(() => {
		if (outcome !== null) {
			outcomeRef.current?.focus();
		} else if (load.status === 'failed') {
			loadFailedRef.current?.focus();
		} else if (load.status === 'ready' && !submitting && !locked) {
			passwordRef.current?.focus();
		}
	}, [load.status, outcome, submitting, locked, feedback]);

	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (finishedRef.current || submitting || locked) return;
		if (password === '') {
			setFeedback({ kind: 'required' });
			return;
		}
		// パスワードは送信したら画面に残さない
		const entered = password;
		setPassword('');
		setSubmitting(true);
		setFeedback(null);
		const result = await submit(entered);
		setSubmitting(false);
		if (finishedRef.current) return;

		switch (result.status) {
			case 'AUTHORIZED':
				finishedRef.current = true;
				setOutcome('AUTHORIZED');
				onClose();
				return;
			case 'EXPIRED':
				finishedRef.current = true;
				setOutcome('EXPIRED');
				return;
			case 'FAILED':
				setFeedback({ kind: result.reason === 'MISMATCH' ? 'failed' : 'notRegistered' });
				return;
			case 'RATE_LIMITED':
				setLocked(true);
				setFeedback({
					kind: 'rateLimited',
					seconds: Math.max(1, Math.ceil(result.retryAfterMs / 1000)),
				});
				return;
			case 'ERROR':
				setFeedback({ kind: 'error', code: result.errorCode });
				return;
		}
	};

	/** 認証を依頼し、応答を検証する。失敗・不正な応答は ERROR として扱う（Fail Closed） */
	const submit = async (entered: string): Promise<AuthSubmitResult> => {
		let result: AuthSubmitResult;
		try {
			const parsed = AuthSubmitResultSchema.safeParse(await gateway.submitPassword(entered));
			if (!parsed.success) {
				record({
					level: 'ERROR',
					event: 'auth.screen_submit_invalid',
					message: 'The authentication result failed validation',
					result: 'FAILURE',
					errorCode: 'AUTH_VERIFICATION_FAILED',
				});
				return { status: 'ERROR', errorCode: 'AUTH_VERIFICATION_FAILED' };
			}
			result = parsed.data;
		} catch (error) {
			record({
				level: 'ERROR',
				event: 'auth.screen_submit_failed',
				message: 'Failed to request authentication',
				result: 'FAILURE',
				error,
				errorCode: 'AUTH_VERIFICATION_FAILED',
			});
			return { status: 'ERROR', errorCode: 'AUTH_VERIFICATION_FAILED' };
		}
		record({
			level: result.status === 'AUTHORIZED' ? 'INFO' : 'WARN',
			event: 'auth.screen_submitted',
			message: `Authentication result: ${result.status}`,
			result: SUBMIT_LOG_RESULTS[result.status],
			...(result.status === 'ERROR' ? { errorCode: result.errorCode } : {}),
		});
		return result;
	};

	if (outcome !== null) {
		return (
			<div className="mt-4 flex flex-col items-start gap-3">
				<p ref={outcomeRef} tabIndex={-1} role="status" className="font-medium">
					{t(OUTCOME_MESSAGES[outcome])}
				</p>
				<Button variant="secondary" onClick={onClose}>
					{t('auth.close')}
				</Button>
			</div>
		);
	}

	const cancelButton = (
		<Button variant="secondary" onClick={() => cancel('USER_CANCELLED')}>
			{t('auth.cancel')}
		</Button>
	);

	if (load.status === 'loading') {
		return (
			<div className="mt-4 flex flex-col items-start gap-3">
				<p role="status">{t('auth.loading')}</p>
				{cancelButton}
			</div>
		);
	}

	if (load.status === 'failed') {
		return (
			<div ref={loadFailedRef} tabIndex={-1} className="mt-4 flex flex-col gap-3">
				<ErrorNotice code="AUTH_VERIFICATION_FAILED" detail={t('auth.loadFailed')}>
					<div>{cancelButton}</div>
				</ErrorNotice>
			</div>
		);
	}

	const busy = submitting || locked;
	return (
		<div className="mt-4 flex max-w-2xl flex-col gap-4">
			<p>{t('auth.description')}</p>
			<AuthRequestDetails view={load.view} headingId={detailsHeadingId} />
			<form
				noValidate
				onSubmit={(event) => void handleSubmit(event)}
				aria-describedby={detailsHeadingId}
				className="flex flex-col gap-3 rounded border border-gray-300 p-3 dark:border-gray-700"
			>
				<div className="flex flex-col gap-1">
					<label htmlFor={`${passwordDescriptionId}-input`} className="font-medium">
						{t('auth.password.label')}
					</label>
					<p id={passwordDescriptionId} className="text-xs text-gray-600 dark:text-gray-400">
						{t('auth.password.description')}
					</p>
					<input
						ref={passwordRef}
						id={`${passwordDescriptionId}-input`}
						type="password"
						autoComplete="off"
						value={password}
						disabled={busy}
						aria-describedby={`${passwordDescriptionId} ${feedbackId}`}
						aria-invalid={feedback !== null && feedback.kind !== 'rateLimited'}
						onChange={(event) => setPassword(event.target.value)}
						className="rounded border border-gray-400 bg-white px-2 py-1 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:focus-visible:outline-blue-300"
					/>
				</div>
				<div id={feedbackId}>
					<FeedbackMessage feedback={feedback} />
				</div>
				<div className="flex flex-wrap gap-2">
					<Button type="submit" variant="danger" disabled={busy}>
						{submitting ? t('auth.submitting') : t('auth.submit')}
					</Button>
					{cancelButton}
				</div>
				<p className="text-xs text-gray-600 dark:text-gray-400">{t('auth.cancelHint')}</p>
			</form>
		</div>
	);
}

function FeedbackMessage({ feedback }: { feedback: Feedback | null }) {
	const { t } = useI18n();
	if (feedback === null) return null;
	if (feedback.kind === 'error') {
		return <ErrorNotice code={feedback.code} detail={t('auth.result.error')} />;
	}
	const text =
		feedback.kind === 'required'
			? t('auth.password.required')
			: feedback.kind === 'failed'
				? t('auth.result.failed')
				: feedback.kind === 'notRegistered'
					? t('auth.result.notRegistered')
					: t('auth.result.rateLimited', { seconds: feedback.seconds });
	return (
		<p role="alert" className="flex items-start gap-1 text-red-800 dark:text-red-300">
			<span aria-hidden="true">✕</span>
			{text}
		</p>
	);
}
