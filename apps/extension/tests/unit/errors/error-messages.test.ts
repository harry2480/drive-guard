import { ERROR_CODES, getErrorMessageKey } from '@/src/errors/error-codes';
import {
	ERROR_MESSAGE_LOCALES,
	ERROR_MESSAGES,
	getErrorMessage,
} from '@/src/errors/error-messages';
import { describe, expect, it } from 'vitest';

describe('エラーの表示用メッセージ', () => {
	it.each(ERROR_MESSAGE_LOCALES)('%s の全エラーコードに空でないメッセージがある', (locale) => {
		for (const code of ERROR_CODES) {
			expect(getErrorMessage(code, locale).length).toBeGreaterThan(0);
		}
	});

	it.each(ERROR_MESSAGE_LOCALES)(
		'%s のメッセージキーはエラーコードと一対一に対応する',
		(locale) => {
			const expectedKeys = ERROR_CODES.map(getErrorMessageKey).sort();
			expect(Object.keys(ERROR_MESSAGES[locale]).sort()).toEqual(expectedKeys);
		},
	);

	it('日本語と英語で異なるメッセージを返す', () => {
		expect(getErrorMessage('AUTH_FAILED', 'ja')).toBe('認証に失敗しました。');
		expect(getErrorMessage('AUTH_FAILED', 'en')).toBe('Authentication failed.');
	});

	it('メッセージにエラーコードそのものを埋め込まない', () => {
		for (const locale of ERROR_MESSAGE_LOCALES) {
			for (const code of ERROR_CODES) {
				expect(getErrorMessage(code, locale)).not.toContain(code);
			}
		}
	});
});
