import type { AuthorizationManager } from '@/src/authorization/authorization-manager';
import {
	type GrantBinding,
	GrantBindingSchema,
	normalizeResourceIds,
} from '@/src/authorization/grant-binding';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { LogContext } from '@/src/logging/log-context';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	evaluateSettingsChange,
	type SettingsChangeEvaluation,
	type SettingsChangeScope,
} from '@/src/protection/evaluate-settings-change';

/**
 * 保護を弱める設定変更の認証ゲート（要件 FR-018、FR-014、AC-034・AC-035・AC-075）。
 *
 * 設定変更を evaluateSettingsChange で判定し、次のとおり扱う。
 * - ALLOW（保護対象の追加・範囲拡大など）: 認証なしで変更を適用する
 * - REQUIRE_AUTH: 認証許可（#45）を消費できた場合だけ変更を適用する。
 *   許可が渡されない場合は適用せず `auth_required` を返す。
 *   許可の操作種別・アカウント・対象ID集合が変更の内容と一致しない場合は、許可を消費せずに拒否する
 *   渡された文脈が発行時の文脈と異なる場合は、Authorization Manager が文脈変更として許可を失効させる（#46、FR-015）
 * - DENY（入力不正）: 適用しない（Fail Closed）
 *
 * 消費後に変更の適用が失敗しても許可は復活させない（FR-014）。失敗は記録してから reject する。
 * 判定・結果は共通 Logger に記録する。開始ログを記録できない場合は変更を適用しない。
 */

/** ゲートのログイベント名 */
export const SETTINGS_CHANGE_EVENT = 'settings_change.apply';

/** 認証画面で得た認証許可と、適用しようとしている変更の文脈 */
export type SettingsChangeAuthorization = {
	readonly grantId: unknown;
	readonly binding: unknown;
};

export type SettingsChangeGateResult<T> =
	| {
			readonly status: 'applied';
			readonly value: T;
			readonly evaluation: SettingsChangeEvaluation;
	  }
	/** 認証が必要だが認証許可が渡されていない。変更は適用していない */
	| {
			readonly status: 'auth_required';
			readonly evaluation: Extract<SettingsChangeEvaluation, { decision: 'REQUIRE_AUTH' }>;
	  }
	/** 変更を拒否した。変更は適用していない */
	| {
			readonly status: 'rejected';
			readonly errorCode: ErrorCode;
			readonly evaluation: SettingsChangeEvaluation;
	  };

export type SettingsChangeGate = {
	/**
	 * 設定変更を判定し、認証が不要か、認証許可を消費できた場合だけ applyChange を呼ぶ。
	 * applyChange が失敗した場合は記録してからそのエラーで reject する。
	 */
	apply<T>(
		change: unknown,
		authorization: SettingsChangeAuthorization | null,
		applyChange: (trace: TraceContext) => Promise<T>,
		trace?: TraceContext | null,
	): Promise<SettingsChangeGateResult<T>>;
};

export type SettingsChangeGateDependencies = {
	readonly authorizationManager: Pick<AuthorizationManager, 'consume'>;
	readonly logger: Logger;
};

const sameIds = (a: readonly string[], b: readonly string[]): boolean => {
	const left = normalizeResourceIds(a);
	const right = normalizeResourceIds(b);
	return left.length === right.length && left.every((id, index) => id === right[index]);
};

/** 認証許可の文脈が、判定した変更の操作種別・範囲と一致するかを確認する */
const matchesChange = (
	binding: GrantBinding,
	operationType: GrantBinding['operation'],
	scope: SettingsChangeScope,
): boolean =>
	binding.operation === operationType &&
	binding.accountId === scope.accountId &&
	sameIds(binding.resourceIds, scope.resourceIds);

const evaluationContext = (evaluation: SettingsChangeEvaluation): LogContext => ({
	changeKind: evaluation.kind,
	decision: evaluation.decision,
	reasonCode: evaluation.reasonCode,
	...(evaluation.decision === 'REQUIRE_AUTH' ? { operationType: evaluation.operationType } : {}),
});

export const createSettingsChangeGate = (
	deps: SettingsChangeGateDependencies,
): SettingsChangeGate => {
	const { authorizationManager, logger } = deps;

	const apply = async <T>(
		change: unknown,
		authorization: SettingsChangeAuthorization | null,
		applyChange: (trace: TraceContext) => Promise<T>,
		trace?: TraceContext | null,
	): Promise<SettingsChangeGateResult<T>> => {
		const evaluation = evaluateSettingsChange(change);
		const context = evaluationContext(evaluation);
		const scope = evaluation.decision === 'REQUIRE_AUTH' ? evaluation.scope : null;
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'CONFIG',
			event: SETTINGS_CHANGE_EVENT,
			message: '設定変更の適用を開始しました',
			...(scope === null ? {} : { accountId: scope.accountId, resourceIds: scope.resourceIds }),
			context,
			parent: trace,
		});

		const reject = async (
			errorCode: ErrorCode,
			message: string,
			extra: LogContext = {},
		): Promise<Extract<SettingsChangeGateResult<T>, { status: 'rejected' }>> => {
			await span.end({
				level: 'WARN',
				result: 'BLOCKED',
				message,
				errorCode,
				context: { ...context, ...extra },
			});
			return { status: 'rejected', errorCode, evaluation };
		};

		if (evaluation.decision === 'DENY') {
			return reject(evaluation.errorCode, '不正な設定変更を拒否しました');
		}
		if (evaluation.decision === 'REQUIRE_AUTH') {
			if (authorization === null) {
				await span.end({
					level: 'INFO',
					result: 'BLOCKED',
					message: '保護を弱める設定変更のため追加認証が必要です',
					context,
				});
				return { status: 'auth_required', evaluation };
			}
			const binding = GrantBindingSchema.safeParse(authorization.binding);
			if (
				!binding.success ||
				!matchesChange(binding.data, evaluation.operationType, evaluation.scope)
			) {
				// 別の操作・対象のための許可を消費させない
				return reject('GRANT_MISMATCH', '認証許可が設定変更と一致しないため拒否しました', {
					reason: binding.success ? 'binding_mismatch' : 'invalid_binding',
				});
			}
			const consumed = await authorizationManager.consume(authorization.grantId, binding.data);
			if (!consumed.ok) {
				return reject(consumed.errorCode, '認証許可を消費できないため設定変更を拒否しました');
			}
		}

		let value: T;
		try {
			value = await applyChange(span.context);
		} catch (error) {
			// 消費済みの認証許可は復活させない（FR-014）
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: '設定変更の適用に失敗しました',
				error,
				context,
			});
			throw error;
		}
		await span.end({
			level: 'INFO',
			result: 'SUCCESS',
			message: '設定変更を適用しました',
			context,
		});
		return { status: 'applied', value, evaluation };
	};

	return { apply };
};
