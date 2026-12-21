import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { LogContext } from '@/src/logging/log-context';
import type { LogInput, Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { AuthSettingsStatus } from '@/src/operations/auth-settings-service';
import {
	checkProtectionFunction,
	type SetupCheckFailureReason,
} from '@/src/operations/setup-self-check';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { ExtensionState, SetupStatus } from '@/src/schemas/local-settings';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import {
	SETUP_STEPS,
	type SetupProgress,
	type SetupProgressStore,
	type SetupStep,
} from '@/src/storage/setup-progress-store';

/**
 * 初期セットアップ（UI-001、要件 FR-001、AC-082）の進行管理。
 *
 * - 工程（SETUP_STEPS）を順に1つずつ完了させる。工程ごとに完了条件を確認し、満たさない場合は先へ進めない
 * - 進行状態（setupStatus）は開始時に IN_PROGRESS とし、全工程の完了を確認できた場合だけ COMPLETED にする。
 *   拡張機能の状態は COMPLETED になるまで ACTIVE にならない（derive-extension-state.ts）
 * - どの工程まで終えたかを保存し、中断・再開できるようにする。保存した進み具合を読めない場合は
 *   最初の工程からやり直す（工程を飛ばさない）
 * - 開始・各工程の開始と結果・失敗理由・中断・再開・完了を共通 Logger で記録する。
 *   工程の完了は記録を保存できた場合だけ確定する
 *
 * 画面はこの InitialSetupService だけに依存し、テストではフェイクに差し替える。
 * データの取得・保存は InitialSetupPorts を通して行い、取得元を差し替えられるようにする。
 */

export const SETUP_EVENTS = {
	started: 'setup.started',
	resumed: 'setup.resumed',
	openFailed: 'setup.open_failed',
	progressUnreadable: 'setup.progress_unreadable',
	stepStarted: 'setup.step_started',
	stepCompleted: 'setup.step_completed',
	stepFailed: 'setup.step_failed',
	interrupted: 'setup.interrupted',
	interruptFailed: 'setup.interrupt_failed',
	completed: 'setup.completed',
	completeFailed: 'setup.complete_failed',
	logCheck: 'setup.log_check',
} as const;

export type SetupSession =
	| { readonly status: 'completed' }
	| {
			readonly status: 'in_progress' | 'interrupted';
			readonly currentStep: SetupStep;
			readonly completedSteps: readonly SetupStep[];
			/** 前回の続きから再開したか */
			readonly resumed: boolean;
	  };

export type SetupStepFailureReason =
	| SetupCheckFailureReason
	/** 現在の工程ではない（順序を飛ばした、完了済み・中断中など） */
	| 'NOT_CURRENT_STEP'
	/** 識別済みの Google アカウントがない */
	| 'NO_IDENTIFIED_ACCOUNT'
	/** 削除専用パスワードが登録されていない */
	| 'PASSWORD_NOT_REGISTERED'
	/** 未使用のリカバリーコードがない */
	| 'NO_RECOVERY_CODES'
	/** 記録したログを保存先から読み戻せなかった、または工程の結果を記録できなかった */
	| 'LOG_NOT_PERSISTED'
	/** 確認に必要なデータの読み込み・保存に失敗した */
	| 'CHECK_FAILED';

export type SetupStepResult =
	| { readonly ok: true; readonly session: SetupSession }
	| {
			readonly ok: false;
			readonly reason: SetupStepFailureReason;
			readonly errorCode: ErrorCode;
	  };

export type InitialSetupService = {
	/**
	 * セットアップを開始または再開する。未開始なら IN_PROGRESS にして最初の工程から、
	 * 実行中なら保存した進み具合の続きから始める。進行状態を読み書きできない場合は reject する
	 */
	open(): Promise<SetupSession>;
	/** 現在の工程の完了条件を確認し、満たせば次の工程へ進む。最後の工程ならセットアップを完了する */
	completeStep(step: SetupStep): Promise<SetupStepResult>;
	/** セットアップを中断する。進み具合は保存され、open() で再開できる。保存できない場合は reject する */
	interrupt(): Promise<SetupSession>;
	/** 識別済みの Google アカウント（工程3で表示する） */
	listIdentifiedAccounts(): Promise<readonly GoogleAccount[]>;
};

/** データの取得・保存。本番の実装は create-initial-setup-runtime.ts、テストではフェイクを渡す */
export type InitialSetupPorts = {
	readonly loadSetupStatus: () => Promise<SetupStatus>;
	readonly saveSetupStatus: (status: SetupStatus) => Promise<void>;
	readonly progress: SetupProgressStore;
	readonly listAccounts: () => Promise<readonly GoogleAccount[]>;
	readonly getAuthStatus: () => Promise<AuthSettingsStatus>;
	readonly listProtectedResources: () => Promise<readonly ProtectedResource[]>;
	/** Service Worker が保存した拡張機能の状態 */
	readonly loadExtensionState: () => Promise<ExtensionState>;
	/** 保存先から指定した Trace のログのイベント名を読み出す */
	readonly findLogEvents: (traceId: string) => Promise<readonly string[]>;
};

export type InitialSetupServiceDependencies = {
	readonly ports: InitialSetupPorts;
	readonly logger: Pick<Logger, 'log' | 'startTrace'>;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
};

type StepFailure = Extract<SetupStepResult, { readonly ok: false }>;
type CheckOutcome = { readonly ok: true } | StepFailure;

const LAST_STEP = SETUP_STEPS[SETUP_STEPS.length - 1] as SetupStep;

/** 完了とする前に再確認する工程（保存されたデータで確認できるもの） */
const DURABLE_STEPS: readonly SetupStep[] = [
	'ACCOUNT',
	'AUTH_METHOD',
	'RECOVERY_CODES',
	'PROTECTED_RESOURCES',
];

const stepNumber = (step: SetupStep) => SETUP_STEPS.indexOf(step) + 1;

/** 保存された完了済み工程のうち、先頭から順に並んでいる部分だけを採用する（工程を飛ばさない） */
const completedPrefix = (steps: readonly SetupStep[]): SetupStep[] => {
	const prefix: SetupStep[] = [];
	for (const [index, step] of SETUP_STEPS.entries()) {
		if (steps[index] !== step) break;
		prefix.push(step);
	}
	// 全工程が完了済みなのに未完了の場合（完了の保存に失敗した場合）は、最後の工程からやり直す
	return prefix.length === SETUP_STEPS.length ? prefix.slice(0, -1) : prefix;
};

const nextStep = (completed: readonly SetupStep[]): SetupStep =>
	SETUP_STEPS[completed.length] ?? LAST_STEP;

export const createInitialSetupService = (
	deps: InitialSetupServiceDependencies,
): InitialSetupService => {
	const { ports, logger, now } = deps;
	let session: SetupSession | null = null;
	let trace: TraceContext | null = null;

	const timestamp = () => new Date(now()).toISOString();

	/** 記録の失敗で画面の処理を止めない記録。ログの保存先が使えない場合はコンソールに残す */
	const record = async (input: Omit<LogInput, 'category' | 'trace'>): Promise<boolean> => {
		try {
			await logger.log({ category: 'SYSTEM', trace, ...input });
			return true;
		} catch (logError) {
			console.error('[LOG_PERSIST_FAILED] 初期セットアップの記録に失敗しました', {
				event: input.event,
				logError,
			});
			return false;
		}
	};

	const stepContext = (step: SetupStep, extra: LogContext = {}): LogContext => ({
		step,
		stepNumber: stepNumber(step),
		totalSteps: SETUP_STEPS.length,
		...extra,
	});

	const recordStepStarted = (step: SetupStep) =>
		record({
			level: 'INFO',
			event: SETUP_EVENTS.stepStarted,
			message: `初期セットアップの工程 ${stepNumber(step)}（${step}）を開始しました`,
			result: 'STARTED',
			context: stepContext(step),
		});

	const saveProgress = (completedSteps: readonly SetupStep[], interrupted: boolean) => {
		const progress: SetupProgress = {
			completedSteps: [...completedSteps],
			interrupted,
			updatedAt: timestamp(),
		};
		return ports.progress.save(progress);
	};

	const failure = (reason: SetupStepFailureReason, errorCode: ErrorCode): StepFailure => ({
		ok: false,
		reason,
		errorCode,
	});

	/** 工程3〜8の完了条件の確認。データを読めない場合は reject する */
	const verify = async (step: SetupStep): Promise<CheckOutcome> => {
		switch (step) {
			case 'OVERVIEW':
			case 'UNSUPPORTED_PATHS':
				// 説明を確認したことだけを条件とする
				return { ok: true };
			case 'ACCOUNT': {
				const accounts = await ports.listAccounts();
				return accounts.some((account) => account.identificationStatus === 'identified')
					? { ok: true }
					: failure('NO_IDENTIFIED_ACCOUNT', 'ACCOUNT_UNRESOLVED');
			}
			case 'AUTH_METHOD':
				return (await ports.getAuthStatus()).passwordRegistered
					? { ok: true }
					: failure('PASSWORD_NOT_REGISTERED', 'AUTHENTICATOR_UNAVAILABLE');
			case 'RECOVERY_CODES':
				return (await ports.getAuthStatus()).remainingRecoveryCodes > 0
					? { ok: true }
					: failure('NO_RECOVERY_CODES', 'RECOVERY_CODE_INVALID');
			case 'PROTECTED_RESOURCES':
				return (await ports.listProtectedResources()).length > 0
					? { ok: true }
					: failure('NO_PROTECTED_RESOURCE', 'PROTECTION_UNKNOWN');
			case 'PROTECTION_CHECK': {
				const [extensionState, resources] = await Promise.all([
					ports.loadExtensionState(),
					ports.listProtectedResources(),
				]);
				return checkProtectionFunction({ extensionState, resources });
			}
			case 'LOG_CHECK':
				return verifyLogStorage();
		}
	};

	/** ログを1件記録し、保存先から読み戻せることを確認する（要件 FR-001 の 8） */
	const verifyLogStorage = async (): Promise<CheckOutcome> => {
		const probeTrace = logger.startTrace();
		try {
			await logger.log({
				level: 'INFO',
				category: 'LOGGING',
				event: SETUP_EVENTS.logCheck,
				message: '初期セットアップでログ保存の動作を確認しています',
				result: 'SUCCESS',
				trace: probeTrace,
			});
		} catch (error) {
			const { code } = normalizeError(error, { fallbackCode: 'LOG_PERSIST_FAILED' });
			return failure('LOG_NOT_PERSISTED', code);
		}
		const events = await ports.findLogEvents(probeTrace.traceId);
		return events.includes(SETUP_EVENTS.logCheck)
			? { ok: true }
			: failure('LOG_NOT_PERSISTED', 'LOG_PERSIST_FAILED');
	};

	/** 確認を実行し、データを読めない場合も失敗の結果に変換する（失敗は呼び出し元で記録する） */
	const runVerification = async (
		step: SetupStep,
	): Promise<{ readonly outcome: CheckOutcome; readonly error?: unknown }> => {
		try {
			return { outcome: await verify(step) };
		} catch (error) {
			const { code } = normalizeError(error, { fallbackCode: 'STORAGE_READ_FAILED' });
			return { outcome: failure('CHECK_FAILED', code), error };
		}
	};

	const recordStepFailure = async (step: SetupStep, outcome: StepFailure, error?: unknown) => {
		await record({
			level: outcome.reason === 'CHECK_FAILED' ? 'ERROR' : 'WARN',
			event: SETUP_EVENTS.stepFailed,
			message: `初期セットアップの工程 ${stepNumber(step)}（${step}）を完了できませんでした`,
			result: 'FAILURE',
			errorCode: outcome.errorCode,
			...(error === undefined ? {} : { error }),
			context: stepContext(step, { reason: outcome.reason }),
		});
		return outcome;
	};

	/** 全工程の完了後、保存されたデータで完了条件を再確認してから COMPLETED を保存する */
	const finish = async (): Promise<SetupStepResult> => {
		for (const step of DURABLE_STEPS) {
			const { outcome, error } = await runVerification(step);
			if (!outcome.ok) {
				await record({
					level: 'WARN',
					event: SETUP_EVENTS.completeFailed,
					message: '初期セットアップの完了条件を満たしていないため、完了にしませんでした',
					result: 'FAILURE',
					errorCode: outcome.errorCode,
					...(error === undefined ? {} : { error }),
					context: stepContext(step, { reason: outcome.reason }),
				});
				return outcome;
			}
		}
		try {
			await ports.saveSetupStatus('COMPLETED');
		} catch (error) {
			const { code } = normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' });
			await record({
				level: 'ERROR',
				event: SETUP_EVENTS.completeFailed,
				message: '初期セットアップの完了を保存できませんでした',
				result: 'FAILURE',
				error,
				errorCode: code,
			});
			return failure('CHECK_FAILED', code);
		}
		session = { status: 'completed' };
		try {
			await saveProgress(SETUP_STEPS, false);
		} catch (error) {
			// 進み具合は再開のためだけに使う。完了の判定は setupStatus を正とするため、記録して続ける
			await record({
				level: 'WARN',
				event: SETUP_EVENTS.completeFailed,
				message: '初期セットアップの進み具合を保存できませんでした（完了は保存済みです）',
				result: 'FAILURE',
				error,
				errorCode: 'STORAGE_WRITE_FAILED',
			});
		}
		await record({
			level: 'INFO',
			event: SETUP_EVENTS.completed,
			message: '初期セットアップを完了しました',
			result: 'SUCCESS',
			context: { totalSteps: SETUP_STEPS.length },
		});
		return { ok: true, session };
	};

	const openFailed = async (error: unknown, fallbackCode: ErrorCode): Promise<never> => {
		const { code } = normalizeError(error, { fallbackCode });
		await record({
			level: 'ERROR',
			event: SETUP_EVENTS.openFailed,
			message: '初期セットアップを開始・再開できませんでした',
			result: 'FAILURE',
			error,
			errorCode: code,
		});
		throw error;
	};

	/** 保存した進み具合を読む。読めない場合は最初の工程からやり直す */
	const loadCompletedSteps = async (): Promise<{
		readonly completed: SetupStep[];
		readonly interrupted: boolean;
	}> => {
		try {
			const progress = await ports.progress.load();
			return {
				completed: completedPrefix(progress?.completedSteps ?? []),
				interrupted: progress?.interrupted ?? false,
			};
		} catch (error) {
			await record({
				level: 'WARN',
				event: SETUP_EVENTS.progressUnreadable,
				message: '初期セットアップの進み具合を読み込めないため、最初の工程からやり直します',
				result: 'FAILURE',
				error,
				errorCode: 'STORAGE_READ_FAILED',
			});
			return { completed: [], interrupted: false };
		}
	};

	const open = async (): Promise<SetupSession> => {
		trace = logger.startTrace();
		let status: SetupStatus;
		try {
			status = await ports.loadSetupStatus();
		} catch (error) {
			return openFailed(error, 'STORAGE_READ_FAILED');
		}
		if (status === 'COMPLETED') {
			session = { status: 'completed' };
			return session;
		}

		if (status === 'NOT_STARTED') {
			try {
				await saveProgress([], false);
				await ports.saveSetupStatus('IN_PROGRESS');
			} catch (error) {
				return openFailed(error, 'STORAGE_WRITE_FAILED');
			}
			session = {
				status: 'in_progress',
				currentStep: SETUP_STEPS[0],
				completedSteps: [],
				resumed: false,
			};
			await record({
				level: 'INFO',
				event: SETUP_EVENTS.started,
				message: '初期セットアップを開始しました',
				result: 'STARTED',
				context: { totalSteps: SETUP_STEPS.length },
			});
			await recordStepStarted(session.currentStep);
			return session;
		}

		const { completed, interrupted } = await loadCompletedSteps();
		const currentStep = nextStep(completed);
		try {
			await saveProgress(completed, false);
		} catch (error) {
			return openFailed(error, 'STORAGE_WRITE_FAILED');
		}
		session = { status: 'in_progress', currentStep, completedSteps: completed, resumed: true };
		await record({
			level: 'INFO',
			event: SETUP_EVENTS.resumed,
			message: `初期セットアップを工程 ${stepNumber(currentStep)}（${currentStep}）から再開しました`,
			result: 'STARTED',
			context: stepContext(currentStep, {
				completedCount: completed.length,
				previouslyInterrupted: interrupted,
			}),
		});
		await recordStepStarted(currentStep);
		return session;
	};

	const completeStep = async (step: SetupStep): Promise<SetupStepResult> => {
		const current = session;
		if (current === null || current.status !== 'in_progress' || current.currentStep !== step) {
			return recordStepFailure(step, failure('NOT_CURRENT_STEP', 'UNKNOWN_ERROR'));
		}
		const { outcome, error } = await runVerification(step);
		if (!outcome.ok) {
			return recordStepFailure(step, outcome, error);
		}
		// 工程の結果を記録できた場合だけ完了とする
		const recorded = await record({
			level: 'INFO',
			event: SETUP_EVENTS.stepCompleted,
			message: `初期セットアップの工程 ${stepNumber(step)}（${step}）を完了しました`,
			result: 'SUCCESS',
			context: stepContext(step),
		});
		if (!recorded) {
			return failure('LOG_NOT_PERSISTED', 'LOG_PERSIST_FAILED');
		}
		const completedSteps = [...current.completedSteps, step];
		if (step === LAST_STEP) {
			return finish();
		}
		try {
			await saveProgress(completedSteps, false);
		} catch (saveError) {
			const { code } = normalizeError(saveError, { fallbackCode: 'STORAGE_WRITE_FAILED' });
			return recordStepFailure(step, failure('CHECK_FAILED', code), saveError);
		}
		const next = nextStep(completedSteps);
		session = {
			status: 'in_progress',
			currentStep: next,
			completedSteps,
			resumed: current.resumed,
		};
		await recordStepStarted(next);
		return { ok: true, session };
	};

	const interrupt = async (): Promise<SetupSession> => {
		const current = session;
		if (current === null || current.status !== 'in_progress') {
			throw new Error('実行中の初期セットアップがありません');
		}
		try {
			await saveProgress(current.completedSteps, true);
		} catch (error) {
			const { code } = normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' });
			await record({
				level: 'ERROR',
				event: SETUP_EVENTS.interruptFailed,
				message: '初期セットアップの中断を保存できませんでした',
				result: 'FAILURE',
				error,
				errorCode: code,
				context: stepContext(current.currentStep),
			});
			throw error;
		}
		session = { ...current, status: 'interrupted' };
		await record({
			level: 'INFO',
			event: SETUP_EVENTS.interrupted,
			message: `初期セットアップを工程 ${stepNumber(current.currentStep)}（${current.currentStep}）で中断しました`,
			result: 'INTERRUPTED',
			context: stepContext(current.currentStep, { completedCount: current.completedSteps.length }),
		});
		return session;
	};

	return {
		open,
		completeStep,
		interrupt,
		listIdentifiedAccounts: async () =>
			(await ports.listAccounts()).filter(
				(account) => account.identificationStatus === 'identified',
			),
	};
};
