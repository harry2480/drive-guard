import { describe, expect, it } from 'vitest';
import {
	checkPassword,
	MAX_PASSWORD_LENGTH,
	MIN_PASSWORD_LENGTH,
} from '@/src/auth/password-policy';

describe('checkPassword', () => {
	it('12〜128 文字のパスワードを受け付ける', () => {
		expect(checkPassword('a'.repeat(MIN_PASSWORD_LENGTH))).toEqual({
			ok: true,
			normalized: 'a'.repeat(12),
		});
		expect(checkPassword('a'.repeat(MAX_PASSWORD_LENGTH)).ok).toBe(true);
	});

	it('11 文字以下・129 文字以上を拒否する', () => {
		expect(checkPassword('a'.repeat(11))).toEqual({ ok: false, reason: 'TOO_SHORT' });
		expect(checkPassword('')).toEqual({ ok: false, reason: 'TOO_SHORT' });
		expect(checkPassword('a'.repeat(129))).toEqual({ ok: false, reason: 'TOO_LONG' });
	});

	it('文字列以外を拒否する', () => {
		expect(checkPassword(undefined)).toEqual({ ok: false, reason: 'INVALID_INPUT' });
		expect(checkPassword(123456789012)).toEqual({ ok: false, reason: 'INVALID_INPUT' });
	});

	it('サロゲートペアを1文字として数える', () => {
		// 絵文字 12 個は UTF-16 では 24 単位だが 12 文字として扱う
		expect(checkPassword('😀'.repeat(12)).ok).toBe(true);
		expect(checkPassword('😀'.repeat(11))).toEqual({ ok: false, reason: 'TOO_SHORT' });
		expect(checkPassword('😀'.repeat(65)).ok).toBe(true);
	});

	it('NFC に正規化してから数える', () => {
		// 「が」を「か」+ 結合文字で入力しても同じ値になる
		const decomposed = 'か\u3099'.repeat(12);
		const result = checkPassword(decomposed);
		expect(result).toEqual({ ok: true, normalized: 'が'.repeat(12) });
	});
});
