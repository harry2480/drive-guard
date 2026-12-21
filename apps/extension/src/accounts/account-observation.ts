import { z } from 'zod';

/**
 * 画面（DOM・URL）から取得したアカウント識別情報の検証（要件 FR-021、10.2）。
 *
 * DOM からの抽出は Drive Adapter（#65）が行い、ここでは抽出済みの値を受け取って検証・正規化する。
 * 副作用のない純粋関数として実装する。
 */

/** メールアドレスの最大長（RFC 5321） */
const MAX_EMAIL_LENGTH = 320;
const MAX_DISPLAY_NAME_LENGTH = 500;

/**
 * Drive Adapter が画面から抽出したアカウント識別情報。
 * 外部入力として扱い、Zod で検証してから使う。
 */
export const AccountObservationSchema = z.strictObject({
	/** 画面に表示されたメールアドレス。取得できない場合は null */
	email: z.string().max(MAX_EMAIL_LENGTH).nullable(),
	/** 画面に表示されたアカウント名。取得できない場合は null */
	displayName: z.string().max(MAX_DISPLAY_NAME_LENGTH).nullable(),
	/**
	 * URL の `/u/N/` に含まれる表示上のアカウント番号。取得できない場合は null。
	 * ログイン順で変わるため、恒久的な識別子には使わない（FR-021）
	 */
	accountIndex: z.number().int().nonnegative().nullable(),
});
export type AccountObservation = z.infer<typeof AccountObservationSchema>;

/** アカウントを特定できなかった理由 */
export const ACCOUNT_UNRESOLVED_REASONS = [
	/** 入力が識別情報の形式に合わない */
	'INVALID_OBSERVATION',
	/** メールアドレスを取得できなかった（表示上の番号だけでは特定しない） */
	'EMAIL_MISSING',
	/** メールアドレスの形式が不正 */
	'EMAIL_INVALID',
] as const;
export type AccountUnresolvedReason = (typeof ACCOUNT_UNRESOLVED_REASONS)[number];

export type ResolvedAccountObservation =
	| {
			readonly status: 'identified';
			/** 前後の空白を除き、小文字に正規化したメールアドレス */
			readonly email: string;
			readonly displayName: string | null;
	  }
	| { readonly status: 'unresolved'; readonly reason: AccountUnresolvedReason };

const EmailSchema = z.email();

/**
 * 画面から取得した識別情報を検証し、アカウントを特定できるかを判定する。
 * メールアドレスを取得できない場合は、表示上のアカウント番号があっても unresolved とする（Fail Closed）。
 */
export function resolveAccountObservation(input: unknown): ResolvedAccountObservation {
	const parsed = AccountObservationSchema.safeParse(input);
	if (!parsed.success) {
		return { status: 'unresolved', reason: 'INVALID_OBSERVATION' };
	}
	const email = parsed.data.email?.trim().toLowerCase() ?? '';
	if (email === '') {
		return { status: 'unresolved', reason: 'EMAIL_MISSING' };
	}
	if (!EmailSchema.safeParse(email).success) {
		return { status: 'unresolved', reason: 'EMAIL_INVALID' };
	}
	const displayName = parsed.data.displayName?.trim() ?? '';
	return { status: 'identified', email, displayName: displayName === '' ? null : displayName };
}
