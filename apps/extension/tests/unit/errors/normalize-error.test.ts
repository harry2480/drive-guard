import { AppError } from '@/src/errors/app-error';
import { normalizeError } from '@/src/errors/normalize-error';
import { describe, expect, it } from 'vitest';

describe('normalizeError', () => {
	it('AppError はそのエラーコードを引き継ぎ、fallbackCode より優先する', () => {
		const error = new AppError('GRANT_EXPIRED', '期限切れ');

		const normalized = normalizeError(error, { fallbackCode: 'UNKNOWN_ERROR' });

		expect(normalized).toEqual({
			code: 'GRANT_EXPIRED',
			category: 'AUTHORIZATION',
			messageKey: 'errors.GRANT_EXPIRED',
			message: '期限切れ',
			name: 'AppError',
			stack: error.stack,
		});
	});

	it('Error は既定で UNKNOWN_ERROR に正規化し、メッセージ・例外名・スタックを保持する', () => {
		const error = new TypeError('壊れた値');

		const normalized = normalizeError(error);

		expect(normalized.code).toBe('UNKNOWN_ERROR');
		expect(normalized.category).toBe('UNEXPECTED');
		expect(normalized.messageKey).toBe('errors.UNKNOWN_ERROR');
		expect(normalized.message).toBe('壊れた値');
		expect(normalized.name).toBe('TypeError');
		expect(normalized.stack).toBe(error.stack);
		expect(normalized.stack).toContain('壊れた値');
	});

	it('Error に fallbackCode を指定するとそのコードに正規化する', () => {
		const normalized = normalizeError(new Error('読み込み失敗'), {
			fallbackCode: 'STORAGE_READ_FAILED',
		});

		expect(normalized.code).toBe('STORAGE_READ_FAILED');
		expect(normalized.category).toBe('STORAGE');
	});

	it('スタックを持たない Error は stack を null にする', () => {
		const error = new Error('スタックなし');
		error.stack = undefined;

		expect(normalizeError(error).stack).toBeNull();
	});

	it('メッセージが空の Error はエラーコードをメッセージにする', () => {
		expect(normalizeError(new Error(''), { fallbackCode: 'INIT_FAILED' }).message).toBe(
			'INIT_FAILED',
		);
	});

	it('QuotaExceededError の DOMException は STORAGE_QUOTA_EXCEEDED に正規化する', () => {
		const error = new DOMException('容量超過', 'QuotaExceededError');

		const normalized = normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' });

		expect(normalized.code).toBe('STORAGE_QUOTA_EXCEEDED');
		expect(normalized.category).toBe('STORAGE');
		expect(normalized.name).toBe('QuotaExceededError');
		expect(normalized.message).toBe('容量超過');
	});

	it('対応付けのない DOMException は fallbackCode に正規化する', () => {
		const error = new DOMException('中断', 'AbortError');

		const normalized = normalizeError(error, { fallbackCode: 'PROCESS_INTERRUPTED' });

		expect(normalized.code).toBe('PROCESS_INTERRUPTED');
		expect(normalized.name).toBe('AbortError');
	});

	it('文字列はそのままメッセージにし、スタックと例外名は null にする', () => {
		expect(normalizeError('失敗した')).toEqual({
			code: 'UNKNOWN_ERROR',
			category: 'UNEXPECTED',
			messageKey: 'errors.UNKNOWN_ERROR',
			message: '失敗した',
			name: null,
			stack: null,
		});
	});

	it('空文字列はエラーコードをメッセージにする', () => {
		expect(normalizeError('').message).toBe('UNKNOWN_ERROR');
	});

	it('message を持つオブジェクト（chrome.runtime.lastError 等）はその message を使う', () => {
		const normalized = normalizeError(
			{ message: 'Could not establish connection.' },
			{ fallbackCode: 'INIT_FAILED' },
		);

		expect(normalized.code).toBe('INIT_FAILED');
		expect(normalized.message).toBe('Could not establish connection.');
		expect(normalized.stack).toBeNull();
	});

	it('message が文字列でないオブジェクトは不明値として型名だけを記録する', () => {
		const normalized = normalizeError({ message: 123, password: 'dummy-value' });

		expect(normalized.code).toBe('UNKNOWN_ERROR');
		expect(normalized.message).toBe('Non-error value thrown: object');
		expect(normalized.message).not.toContain('dummy-value');
	});

	it.each([
		[null, 'null'],
		[undefined, 'undefined'],
		[42, 'number'],
		[true, 'boolean'],
		[Symbol('s'), 'symbol'],
		[10n, 'bigint'],
		[['a'], 'array'],
		[() => undefined, 'function'],
	])('不明値 %s は型名 %s だけをメッセージにする', (value, typeName) => {
		const normalized = normalizeError(value, { fallbackCode: 'UNHANDLED_EXCEPTION' });

		expect(normalized.code).toBe('UNHANDLED_EXCEPTION');
		expect(normalized.category).toBe('UNEXPECTED');
		expect(normalized.message).toBe(`Non-error value thrown: ${typeName}`);
		expect(normalized.name).toBeNull();
		expect(normalized.stack).toBeNull();
	});
});
