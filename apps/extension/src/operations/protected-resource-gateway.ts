import { AppError } from '@/src/errors/app-error';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { TraceContext } from '@/src/logging/trace-context';
import type { ProtectedResourceChanges } from '@/src/operations/protected-resource-changes';
import type {
	SettingsChangeAuthorization,
	SettingsChangeGateResult,
} from '@/src/operations/settings-change-gate';
import type { SettingsChangeScope } from '@/src/protection/evaluate-settings-change';
import type { OperationType, ProtectionMode, ResourceType } from '@/src/schemas/enums';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { ProtectedResource } from '@/src/schemas/protected-resource';

/**
 * 保護対象管理画面（UI-004〜006、要件 FR-020）とデータ取得・変更処理との境界。
 *
 * 画面はこのインターフェースだけを通して一覧の取得・登録・保護方式の変更・解除を行い、
 * テストではフェイクに差し替える。変更は保護対象の変更処理（#47 の ProtectedResourceChanges）に委ね、
 * 解除・保護範囲の縮小は認証許可を渡した場合だけ適用される。
 */

/** 一覧表示に使うデータ */
export type ProtectedResourceOverview = {
	readonly resources: readonly ProtectedResource[];
	/** 識別済みの Google アカウント。絞り込みと登録先の選択に使う */
	readonly accounts: readonly GoogleAccount[];
};

/** URL 入力による登録の入力。URL から取り出したリソース ID と、利用者が選んだ種別・保護方式 */
export type RegisterByUrlInput = {
	readonly accountId: string;
	readonly resourceType: ResourceType;
	readonly resourceId: string;
	readonly protectionMode: ProtectionMode;
	readonly displayName: string;
};

/** 変更処理の結果。画面はこの結果に応じて表示を切り替える */
export type ProtectedResourceChangeOutcome =
	| { readonly status: 'registered'; readonly resource: ProtectedResource }
	/** 同じアカウント・種別・リソース ID の保護対象が既にある（FR-002） */
	| { readonly status: 'duplicate'; readonly existing: ProtectedResource }
	| { readonly status: 'updated'; readonly resource: ProtectedResource }
	| { readonly status: 'removed'; readonly resource: ProtectedResource }
	/** 保護を弱める変更のため追加認証が必要。変更は適用していない */
	| {
			readonly status: 'auth_required';
			readonly operationType: OperationType;
			readonly scope: SettingsChangeScope;
	  }
	/** 変更を拒否した（認証許可の不一致・期限切れ、入力不正など）。変更は適用していない */
	| { readonly status: 'rejected'; readonly errorCode: ErrorCode }
	/** 対象の保護対象が見つからない */
	| { readonly status: 'not_found' };

export type ProtectedResourceGateway = {
	/** 保護対象と識別済みアカウントを取得する。取得できない場合は reject する */
	load(): Promise<ProtectedResourceOverview>;
	/**
	 * URL 入力で保護対象を登録する。画面で確認できないため「未確認」として登録し、
	 * Google Drive 上で表示された時点で確認と祖先情報の記録を行う（FR-002）
	 */
	register(input: RegisterByUrlInput): Promise<ProtectedResourceChangeOutcome>;
	changeProtectionMode(
		id: string,
		protectionMode: ProtectionMode,
		authorization: SettingsChangeAuthorization | null,
	): Promise<ProtectedResourceChangeOutcome>;
	remove(
		id: string,
		authorization: SettingsChangeAuthorization | null,
	): Promise<ProtectedResourceChangeOutcome>;
};

/** 保護を弱める変更のために追加認証（UI-007）を求める内容 */
export type ProtectedResourceAuthorizationRequest = {
	readonly operationType: OperationType;
	readonly scope: SettingsChangeScope;
	/** 変更しようとしている保護対象 */
	readonly resource: ProtectedResource;
};

/**
 * 追加認証を行い、認証許可を返す。利用者が認証を完了しなかった場合は null を返す。
 * 認証画面を開けない場合は reject する
 */
export type RequestProtectedResourceAuthorization = (
	request: ProtectedResourceAuthorizationRequest,
) => Promise<SettingsChangeAuthorization | null>;

export type ProtectedResourceGatewayDependencies = {
	readonly loadResources: () => Promise<readonly ProtectedResource[]>;
	readonly loadAccounts: () => Promise<readonly GoogleAccount[]>;
	/**
	 * 保護対象の変更処理。保護ルールの更新は Service Worker の単一の経路から行うため、
	 * 拡張機能ページでは Service Worker との通信路を接続するまで null を渡す。
	 * null の場合、変更はすべて失敗させる（変更を適用しない）
	 */
	readonly changes: ProtectedResourceChanges | null;
	readonly trace?: TraceContext | null;
};

type RepositoryResult =
	| { readonly status: 'registered'; readonly resource: ProtectedResource }
	| { readonly status: 'duplicate'; readonly existing: ProtectedResource }
	| { readonly status: 'updated'; readonly resource: ProtectedResource }
	| { readonly status: 'removed'; readonly resource: ProtectedResource }
	| { readonly status: 'not_found' };

/** 認証ゲートの結果を画面向けの結果に変換する */
const toOutcome = (
	result: SettingsChangeGateResult<RepositoryResult> | { readonly status: 'not_found' },
): ProtectedResourceChangeOutcome => {
	switch (result.status) {
		case 'applied':
			return result.value;
		case 'auth_required':
			return {
				status: 'auth_required',
				operationType: result.evaluation.operationType,
				scope: result.evaluation.scope,
			};
		case 'rejected':
			return { status: 'rejected', errorCode: result.errorCode };
		case 'not_found':
			return result;
	}
};

export function createProtectedResourceGateway(
	deps: ProtectedResourceGatewayDependencies,
): ProtectedResourceGateway {
	const { loadResources, loadAccounts, changes, trace } = deps;

	const requireChanges = (): ProtectedResourceChanges => {
		if (changes === null) {
			throw new AppError('STORAGE_WRITE_FAILED', '保護対象の変更処理が接続されていません');
		}
		return changes;
	};

	return {
		load: async () => {
			const [resources, accounts] = await Promise.all([loadResources(), loadAccounts()]);
			return { resources, accounts };
		},
		register: async (input) =>
			toOutcome(
				await requireChanges().register({ ...input, verificationStatus: 'unknown' }, trace),
			),
		changeProtectionMode: async (id, protectionMode, authorization) =>
			toOutcome(
				await requireChanges().updateProtectionMode(id, protectionMode, authorization, trace),
			),
		remove: async (id, authorization) =>
			toOutcome(await requireChanges().remove(id, authorization, trace)),
	};
}
