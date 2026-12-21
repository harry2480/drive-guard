import { evaluateProtection } from '@/src/protection/evaluate-protection';
import type { ErrorCode } from '@/src/errors/error-codes';
import type { ExtensionState } from '@/src/schemas/local-settings';
import type { ProtectedResource } from '@/src/schemas/protected-resource';

/**
 * 初期セットアップの「保護機能の動作確認」（要件 FR-001 の 7）の判定。副作用を持たない。
 *
 * - Service Worker が保存した拡張機能の状態が SETUP_REQUIRED であること
 *   （初期化中・異常あり（DEGRADED・ERROR）のまま完了させない）
 * - 登録した保護対象それぞれが Protection Engine で直接保護（DIRECT）と判定されること
 * - 判定できない入力が判定不能（UNKNOWN）として扱われること（Fail Closed）
 */

export type SetupCheckFailureReason =
	/** 拡張機能の状態が SETUP_REQUIRED 以外（初期化中・異常あり） */
	| 'EXTENSION_STATE_NOT_READY'
	/** 保護対象が登録されていない */
	| 'NO_PROTECTED_RESOURCE'
	/** 登録済みの保護対象を保護対象と判定できなかった */
	| 'PROTECTION_NOT_APPLIED'
	/** 判定できない入力を判定不能として扱わなかった */
	| 'FAIL_CLOSED_NOT_APPLIED';

export type SetupCheckResult =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly reason: SetupCheckFailureReason;
			readonly errorCode: ErrorCode;
	  };

export type ProtectionSelfCheckInput = {
	readonly extensionState: ExtensionState;
	readonly resources: readonly ProtectedResource[];
};

export const checkProtectionFunction = (input: ProtectionSelfCheckInput): SetupCheckResult => {
	if (input.extensionState !== 'SETUP_REQUIRED') {
		return {
			ok: false,
			reason: 'EXTENSION_STATE_NOT_READY',
			errorCode: input.extensionState === 'INITIALIZING' ? 'INIT_FAILED' : 'PROTECTION_UNKNOWN',
		};
	}
	if (input.resources.length === 0) {
		return { ok: false, reason: 'NO_PROTECTED_RESOURCE', errorCode: 'PROTECTION_UNKNOWN' };
	}
	const rules = [...input.resources];
	for (const resource of input.resources) {
		const evaluation = evaluateProtection({
			target: {
				accountId: resource.accountId,
				resourceId: resource.resourceId,
				resourceType: resource.resourceType,
			},
			// 祖先を持たない対象として判定し、直接保護だけを確認する
			ancestors: { ancestorIds: [], complete: true, source: 'record', recordedAt: null },
			rules,
		});
		if (evaluation.status !== 'DIRECT') {
			return { ok: false, reason: 'PROTECTION_NOT_APPLIED', errorCode: 'PROTECTION_UNKNOWN' };
		}
	}
	// 入力を検証できない場合に、保護なし（UNPROTECTED）ではなく判定不能として止めることを確認する
	if (evaluateProtection({ target: null, ancestors: null, rules }).status !== 'UNKNOWN') {
		return { ok: false, reason: 'FAIL_CLOSED_NOT_APPLIED', errorCode: 'PROTECTION_UNKNOWN' };
	}
	return { ok: true };
};
