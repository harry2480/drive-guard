import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import { StorageIntegrityError, toStorageError } from '@/src/storage/storage-errors';

describe('toStorageError', () => {
	it('AppError はそのまま返す', () => {
		const error = new AppError('MIGRATION_FAILED', 'x');
		expect(toStorageError(error, 'STORAGE_READ_FAILED')).toBe(error);
	});

	it('コードを特定できない例外は指定したコードにし、元の例外を cause に残す', () => {
		const cause = new Error('io error');
		const error = toStorageError(cause, 'STORAGE_WRITE_FAILED');
		expect(error).toMatchObject({ code: 'STORAGE_WRITE_FAILED', message: 'io error', cause });
	});

	it.each([
		['IndexedDB の QuotaExceededError', new DOMException('full', 'QuotaExceededError')],
		['chrome.storage の容量超過メッセージ', new Error('QUOTA_BYTES quota exceeded')],
		['chrome.runtime.lastError 形式', { message: 'Resource::kQuotaBytes quota exceeded' }],
	])('%s を STORAGE_QUOTA_EXCEEDED にする', (_label, cause) => {
		expect(toStorageError(cause, 'STORAGE_WRITE_FAILED').code).toBe('STORAGE_QUOTA_EXCEEDED');
	});
});

describe('StorageIntegrityError', () => {
	it('不正なフィールドのパスだけを保持し、値をメッセージに含めない', () => {
		const parsed = z.object({ email: z.email() }).safeParse({ email: 'secret-value' });
		if (parsed.success) throw new Error('unreachable');
		const error = new StorageIntegrityError('googleAccounts', parsed.error);
		expect(error).toMatchObject({ code: 'STORAGE_READ_FAILED', issuePaths: ['email'] });
		expect(error.message).not.toContain('secret-value');
	});
});
