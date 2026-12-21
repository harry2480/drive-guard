import { AppError } from '@/src/errors/app-error';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	type OperationResultVerification,
	ResultObservationSchema,
	VERIFICATION_METHODS,
	verifyOperationResult,
} from '@/src/operations/operation-result-verification';
import type { OperationType } from '@/src/schemas/enums';

/**
 * 操作の実行結果を確認する（要件 7.5、AC-048）。
 *
 * 確認手段（OperationResultObserver）から観測結果を取得し、operation-result-verification.ts の規則で判定する。
 * 確認手段は差し替え可能なインターフェースとし、Drive の画面からの確認は Drive Adapter が実装する。
 * - 確認手段の失敗・タイムアウト・形式不正は、成功扱いにせず UNKNOWN とする
 * - 確認手段の応答は外部入力のため Zod で検証してから使う
 * - 失敗は呼び出し元に error として返し、呼び出し元が共通 Logger で記録する（握りつぶさない）
 */

/** 確認手段の応答を待つ時間。超えたら確認不能（UNKNOWN）とする */
export const RESULT_OBSERVATION_TIMEOUT_MS = 10_000;

/** 確認手段に渡す、確認したい操作の情報 */
export type ResultObservationRequest = {
	readonly operationId: string;
	readonly operation: OperationType;
	readonly accountId: string | null;
	readonly resourceIds: readonly string[];
	/** 操作を実行したタブ・ドキュメント */
	readonly tabId: number;
	readonly documentId: string;
	readonly trace: TraceContext;
};

/**
 * 実行結果の確認手段。応答は ResultObservationSchema の形式で返す（受け取り側で検証する）。
 * 観測できない場合は `{ status: 'UNAVAILABLE', reason }` を返すか reject する。
 */
export type OperationResultObserver = {
	observe(request: ResultObservationRequest): Promise<unknown>;
};

export type ResultVerificationRequest = ResultObservationRequest & {
	/** 実行を許可した時刻（エポックミリ秒）。これより前の観測は使わない */
	readonly permittedAtMs: number;
};

type ResultVerificationOutcome = {
	readonly verification: OperationResultVerification;
	/** 確認手段の失敗・形式不正の原因。ない場合は null */
	readonly error: unknown;
};

export type OperationResultVerifier = {
	verify(request: ResultVerificationRequest): Promise<ResultVerificationOutcome>;
};

export type OperationResultVerifierDependencies = {
	readonly observer: OperationResultObserver;
	readonly timeoutMs?: number;
};

const TIMEOUT = Symbol('timeout');

export const createOperationResultVerifier = (
	deps: OperationResultVerifierDependencies,
): OperationResultVerifier => {
	const timeoutMs = deps.timeoutMs ?? RESULT_OBSERVATION_TIMEOUT_MS;

	const observeWithTimeout = async (request: ResultObservationRequest) => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		const timeout = new Promise<typeof TIMEOUT>((resolve) => {
			timer = setTimeout(() => resolve(TIMEOUT), timeoutMs);
		});
		try {
			return await Promise.race([deps.observer.observe(request), timeout]);
		} finally {
			if (timer !== null) clearTimeout(timer);
		}
	};

	return {
		async verify(request) {
			const { permittedAtMs, ...observationRequest } = request;
			const judge = (observation: Parameters<typeof verifyOperationResult>[0]['observation']) =>
				verifyOperationResult({
					operation: request.operation,
					accountId: request.accountId,
					expectedResourceIds: request.resourceIds,
					permittedAtMs,
					observation,
				});
			const fallback = (method: string, reason: string, error: unknown) => {
				const verification = judge({ status: 'UNAVAILABLE', reason });
				return { verification: { ...verification, verificationMethod: method }, error };
			};

			let raw: unknown;
			try {
				raw = await observeWithTimeout(observationRequest);
			} catch (error) {
				return fallback(VERIFICATION_METHODS.error, 'OBSERVER_FAILED', error);
			}
			if (raw === TIMEOUT) {
				return fallback(
					VERIFICATION_METHODS.timeout,
					'OBSERVER_TIMEOUT',
					new AppError('OPERATION_RESULT_UNKNOWN', 'Result observation timed out'),
				);
			}
			const parsed = ResultObservationSchema.safeParse(raw);
			if (!parsed.success) {
				return fallback(VERIFICATION_METHODS.invalid, 'OBSERVATION_INVALID', parsed.error);
			}
			return { verification: judge(parsed.data), error: null };
		},
	};
};

/**
 * 確認手段がまだない場合の観測。常に UNAVAILABLE を返し、結果は UNKNOWN として記録される。
 * Drive Adapter が画面からの確認を実装したら差し替える。
 */
export const createUnavailableResultObserver = (reason: string): OperationResultObserver => ({
	observe: async () => ({ status: 'UNAVAILABLE', reason }),
});
