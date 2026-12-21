import { z } from 'zod';

/**
 * 削除専用パスワードの入力ルール（要件 FR-011 代替認証）。
 *
 * 入力方法（IME・OS）による表記ゆれで同じパスワードが別の値にならないよう、Unicode NFC に正規化してから
 * 文字数を数え、ハッシュ化する。文字数はコードポイント単位で数える（サロゲートペアを2文字と数えない）。
 * 副作用のない純粋関数として実装する。
 */

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export type PasswordRejectionReason = 'INVALID_INPUT' | 'TOO_SHORT' | 'TOO_LONG';

export type PasswordPolicyResult =
	| { readonly ok: true; readonly normalized: string }
	| { readonly ok: false; readonly reason: PasswordRejectionReason };

/** 文字数を数える前の受け付け可能な型。文字列以外は拒否する */
const PasswordInputSchema = z.string();

/** パスワードを正規化し、文字数が 12〜128 文字の範囲にあるかを検査する */
export const checkPassword = (input: unknown): PasswordPolicyResult => {
	const parsed = PasswordInputSchema.safeParse(input);
	if (!parsed.success) {
		return { ok: false, reason: 'INVALID_INPUT' };
	}
	const normalized = parsed.data.normalize('NFC');
	const length = [...normalized].length;
	if (length < MIN_PASSWORD_LENGTH) {
		return { ok: false, reason: 'TOO_SHORT' };
	}
	if (length > MAX_PASSWORD_LENGTH) {
		return { ok: false, reason: 'TOO_LONG' };
	}
	return { ok: true, normalized };
};
