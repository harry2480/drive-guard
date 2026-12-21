import { AppError } from '@/src/errors/app-error';
import { describe, expect, it } from 'vitest';

describe('AppError', () => {
	it('エラーコードと分類を保持する Error である', () => {
		const cause = new Error('原因');
		const error = new AppError('STORAGE_READ_FAILED', '設定を読み込めない', { cause });

		expect(error).toBeInstanceOf(Error);
		expect(error.name).toBe('AppError');
		expect(error.code).toBe('STORAGE_READ_FAILED');
		expect(error.category).toBe('STORAGE');
		expect(error.message).toBe('設定を読み込めない');
		expect(error.cause).toBe(cause);
	});
});
