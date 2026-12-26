import { z } from 'zod';
import { type ErrorCode, isErrorCode } from '@/src/errors/error-codes';
import { TargetResourceTypeSchema } from '@/src/protection/evaluate-protection';
import { IdentifierSchema, UuidSchema } from '@/src/schemas/common';
import { OperationTypeSchema, ProtectionModeSchema, ResourceTypeSchema } from '@/src/schemas/enums';

/**
 * 追加認証画面（UI-007、要件 FR-012・FR-007）に表示する認証要求と、認証結果の Zod スキーマ。
 *
 * 認証要求は Service Worker から受け取る外部入力のため、画面で strict に検証してから表示する。
 * 秘密情報（パスワード・ハッシュ・リカバリーコード・認証許可）は含めない。
 */

/** 認証画面に表示する対象リソース（要件 FR-007：対象リソース） */
export const AuthRequestTargetSchema = z.strictObject({
	resourceId: IdentifierSchema,
	name: z.string(),
	resourceType: TargetResourceTypeSchema,
	/** 対象そのものが保護されているか、子孫に保護対象を含むか */
	protected: z.boolean(),
	/**
	 * 所属フォルダを画面から読み取れないため、保護対象の可能性を否定できないか（要件 10.4）。
	 * protected と同時に true にはならない
	 */
	possiblyProtected: z.boolean(),
});
export type AuthRequestTarget = z.infer<typeof AuthRequestTargetSchema>;

/** 保護ルールが適用された根拠。DESCENDANT は対象の子孫にある保護対象（間接削除） */
export const AUTH_RULE_BASES = ['DIRECT', 'INHERITED', 'DESCENDANT'] as const;
export const AuthRuleBasisSchema = z.enum(AUTH_RULE_BASES);
export type AuthRuleBasis = z.infer<typeof AuthRuleBasisSchema>;

/** 適用される保護ルール（要件 FR-012） */
export const AuthRequestRuleSchema = z.strictObject({
	ruleId: UuidSchema,
	resourceId: IdentifierSchema,
	displayName: z.string(),
	resourceType: ResourceTypeSchema,
	protectionMode: ProtectionModeSchema,
	basis: AuthRuleBasisSchema,
});
export type AuthRequestRule = z.infer<typeof AuthRequestRuleSchema>;

/** 間接的に影響を受ける保護対象（要件 FR-007） */
export const AuthAffectedResourceSchema = z.strictObject({
	resourceId: IdentifierSchema,
	displayName: z.string(),
	resourceType: ResourceTypeSchema,
});
export type AuthAffectedResource = z.infer<typeof AuthAffectedResourceSchema>;

/** 所属ドライブの種別。画面から判定できない場合は UNKNOWN */
export const DRIVE_KINDS = ['MY_DRIVE', 'SHARED_DRIVE', 'UNKNOWN'] as const;
export const DriveKindSchema = z.enum(DRIVE_KINDS);
export type DriveKind = z.infer<typeof DriveKindSchema>;

/**
 * 認証方式。WebAuthn（#44）は保留中のため、初期版は削除専用パスワードのみを受け付ける。
 * WebAuthn を追加するときはここを拡張し、画面に認証方式の選択を加える。
 */
export const AuthRequestMethodSchema = z.literal('password');
export type AuthRequestMethod = z.infer<typeof AuthRequestMethodSchema>;

/** 認証画面に表示する認証要求 */
export const AuthRequestViewSchema = z
	.strictObject({
		requestId: UuidSchema,
		operation: OperationTypeSchema,
		account: z.strictObject({
			accountId: IdentifierSchema,
			email: z.email().nullable(),
		}),
		drive: z.strictObject({
			kind: DriveKindSchema,
			/** 共有ドライブ名。マイドライブ・不明の場合は null */
			name: z.string().nullable(),
		}),
		/** 全選択件数 */
		totalCount: z.number().int().min(1),
		/** 保護対象件数 */
		protectedCount: z.number().int().min(0),
		/** 所属フォルダを読み取れず保護対象の可能性がある件数（要件 10.4） */
		possiblyProtectedCount: z.number().int().min(0),
		/** 対象リソース（選択順）。件数は totalCount と一致する */
		targets: z.array(AuthRequestTargetSchema).min(1),
		/**
		 * 適用される保護ルール。保護対象を含む場合は1件以上ある。
		 * 保護対象の可能性がある対象だけの場合は、所属フォルダを読み取れずルールを特定できないため空になりうる
		 */
		rules: z.array(AuthRequestRuleSchema),
		affectedProtectedResources: z.array(AuthAffectedResourceSchema),
		authMethod: AuthRequestMethodSchema,
	})
	.superRefine((value, ctx) => {
		// 件数と一覧が食い違う要求は、利用者に誤った内容を示すことになるため受け付けない
		if (value.targets.length !== value.totalCount) {
			ctx.addIssue({
				code: 'custom',
				path: ['totalCount'],
				message: 'totalCount は targets の件数と一致しなければならない',
			});
		}
		if (value.targets.filter((target) => target.protected).length !== value.protectedCount) {
			ctx.addIssue({
				code: 'custom',
				path: ['protectedCount'],
				message: 'protectedCount は保護対象の targets の件数と一致しなければならない',
			});
		}
		if (
			value.targets.filter((target) => target.possiblyProtected).length !==
			value.possiblyProtectedCount
		) {
			ctx.addIssue({
				code: 'custom',
				path: ['possiblyProtectedCount'],
				message:
					'possiblyProtectedCount は保護対象の可能性がある targets の件数と一致しなければならない',
			});
		}
		if (value.targets.some((target) => target.protected && target.possiblyProtected)) {
			ctx.addIssue({
				code: 'custom',
				path: ['targets'],
				message: '保護対象と保護対象の可能性ありは同時に指定できない',
			});
		}
		// 認証を求める以上、保護対象か保護対象の可能性がある対象を含む
		if (value.protectedCount + value.possiblyProtectedCount === 0) {
			ctx.addIssue({
				code: 'custom',
				path: ['protectedCount'],
				message: '保護対象または保護対象の可能性がある対象を1件以上含まなければならない',
			});
		}
		if (value.protectedCount > 0 && value.rules.length === 0) {
			ctx.addIssue({
				code: 'custom',
				path: ['rules'],
				message: '保護対象を含む場合は適用される保護ルールが1件以上なければならない',
			});
		}
	});
export type AuthRequestView = z.infer<typeof AuthRequestViewSchema>;

const ErrorCodeSchema = z.custom<ErrorCode>(isErrorCode);

/**
 * 認証結果。照合に失敗した理由は「不一致」「未登録」だけを区別し、それ以上の手がかりを画面に渡さない。
 * - AUTHORIZED: 認証に成功し、認証許可が発行された
 * - RATE_LIMITED: 連続失敗による待機中（要件 FR-016）
 * - EXPIRED: 認証要求が無効になった（期限切れ・対象の変化・失効）
 * - ERROR: 認証処理自体が失敗した（Fail Closed で操作は許可しない）
 */
export const AuthSubmitResultSchema = z.discriminatedUnion('status', [
	z.strictObject({ status: z.literal('AUTHORIZED') }),
	z.strictObject({
		status: z.literal('FAILED'),
		reason: z.enum(['MISMATCH', 'NOT_REGISTERED']),
	}),
	z.strictObject({
		status: z.literal('RATE_LIMITED'),
		retryAfterMs: z.number().int().nonnegative(),
	}),
	z.strictObject({ status: z.literal('EXPIRED') }),
	z.strictObject({ status: z.literal('ERROR'), errorCode: ErrorCodeSchema }),
]);
export type AuthSubmitResult = z.infer<typeof AuthSubmitResultSchema>;

/** キャンセルの契機。画面を閉じた場合もキャンセルとして扱う（要件 FR-012、AC-021・AC-038） */
export const AUTH_CANCEL_REASONS = ['USER_CANCELLED', 'WINDOW_CLOSED'] as const;
export type AuthCancelReason = (typeof AUTH_CANCEL_REASONS)[number];
