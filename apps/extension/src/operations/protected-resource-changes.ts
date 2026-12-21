import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import {
	SETTINGS_CHANGE_EVENT,
	type SettingsChangeAuthorization,
	type SettingsChangeGate,
	type SettingsChangeGateResult,
} from '@/src/operations/settings-change-gate';
import type { SettingsChange } from '@/src/protection/evaluate-settings-change';
import type { ProtectionMode } from '@/src/schemas/enums';
import type {
	ProtectedResourceRepository,
	RegisterProtectedResourceInput,
	RegisterProtectedResourceResult,
	RemoveProtectedResourceResult,
	UpdateProtectedResourceResult,
} from '@/src/storage/protected-resource-repository';

/**
 * 保護対象の登録・保護モード変更・解除を、設定変更の認証ゲートを通して行う（要件 FR-018、AC-034）。
 *
 * 保護対象リポジトリ（#30）は認証を行わないため、画面やメッセージ処理からはこのモジュールを使う。
 * - 登録（保護対象の追加）と保護範囲の拡大は認証なしで適用する
 * - 解除と保護範囲の縮小（recursive → self）は認証許可を消費できた場合だけ適用する
 * 判定には保存済みの保護対象の現在値を使う。対象が見つからない場合は認証許可を消費せず、記録して not_found を返す。
 */

/** 対象の保護対象が見つからない（変更していない） */
type NotFound = { readonly status: 'not_found' };

export type ProtectedResourceChanges = {
	register(
		input: RegisterProtectedResourceInput,
		trace?: TraceContext | null,
	): Promise<SettingsChangeGateResult<RegisterProtectedResourceResult>>;
	updateProtectionMode(
		id: string,
		protectionMode: ProtectionMode,
		authorization: SettingsChangeAuthorization | null,
		trace?: TraceContext | null,
	): Promise<SettingsChangeGateResult<UpdateProtectedResourceResult> | NotFound>;
	remove(
		id: string,
		authorization: SettingsChangeAuthorization | null,
		trace?: TraceContext | null,
	): Promise<SettingsChangeGateResult<RemoveProtectedResourceResult> | NotFound>;
};

export type ProtectedResourceChangesDependencies = {
	readonly repository: ProtectedResourceRepository;
	readonly gate: SettingsChangeGate;
	readonly logger: Logger;
};

export const createProtectedResourceChanges = (
	deps: ProtectedResourceChangesDependencies,
): ProtectedResourceChanges => {
	const { repository, gate, logger } = deps;

	const notFound = async (
		id: string,
		trace: TraceContext | null | undefined,
	): Promise<NotFound> => {
		await logger.log({
			level: 'WARN',
			category: 'CONFIG',
			event: SETTINGS_CHANGE_EVENT,
			message: '変更対象の保護対象が見つからないため設定変更を適用しませんでした',
			result: 'FAILURE',
			errorCode: 'RESOURCE_NOT_FOUND',
			context: { protectedResourceId: id },
			trace,
		});
		return { status: 'not_found' };
	};

	return {
		register: (input, trace) => {
			const change: SettingsChange = {
				kind: 'ADD_PROTECTED_RESOURCE',
				accountId: input.accountId,
				resourceId: input.resourceId,
			};
			return gate.apply(change, null, (spanTrace) => repository.register(input, spanTrace), trace);
		},

		updateProtectionMode: async (id, protectionMode, authorization, trace) => {
			const current = await repository.get(id, trace);
			if (current === undefined) {
				return notFound(id, trace);
			}
			const change: SettingsChange = {
				kind: 'CHANGE_PROTECTION_MODE',
				accountId: current.accountId,
				resourceId: current.resourceId,
				from: current.protectionMode,
				to: protectionMode,
			};
			return gate.apply(
				change,
				authorization,
				(spanTrace) => repository.updateProtectionMode(id, protectionMode, spanTrace),
				trace,
			);
		},

		remove: async (id, authorization, trace) => {
			const current = await repository.get(id, trace);
			if (current === undefined) {
				return notFound(id, trace);
			}
			const change: SettingsChange = {
				kind: 'REMOVE_PROTECTED_RESOURCE',
				accountId: current.accountId,
				resourceId: current.resourceId,
			};
			return gate.apply(
				change,
				authorization,
				(spanTrace) => repository.remove(id, spanTrace),
				trace,
			);
		},
	};
};
