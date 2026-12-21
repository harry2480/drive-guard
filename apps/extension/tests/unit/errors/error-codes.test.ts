import {
	ERROR_CATEGORIES,
	ERROR_CODES,
	ERROR_DEFINITIONS,
	getErrorCategory,
	getErrorMessageKey,
	isErrorCode,
} from '@/src/errors/error-codes';
import { describe, expect, it } from 'vitest';

/** 要件 9.2 の標準エラーコード一覧 */
const REQUIRED_CODES = [
	'INIT_FAILED',
	'ACCOUNT_UNRESOLVED',
	'ACCOUNT_MISMATCH',
	'RESOURCE_UNRESOLVED',
	'RESOURCE_NOT_FOUND',
	'RESOURCE_ACCESS_DENIED',
	'HIERARCHY_UNRESOLVED',
	'PROTECTION_UNKNOWN',
	'PROTECTION_BLOCKED',
	'AUTH_FAILED',
	'AUTH_CANCELLED',
	'AUTH_TIMEOUT',
	'AUTH_RATE_LIMITED',
	'AUTHENTICATOR_UNAVAILABLE',
	'AUTH_VERIFICATION_FAILED',
	'GRANT_EXPIRED',
	'GRANT_CONSUMED',
	'GRANT_MISMATCH',
	'GRANT_REPLAY_DETECTED',
	'TARGET_CHANGED',
	'CONFIG_CHANGED',
	'API_UNAUTHORIZED',
	'API_FORBIDDEN',
	'API_RATE_LIMITED',
	'API_TIMEOUT',
	'API_REQUEST_FAILED',
	'STORAGE_READ_FAILED',
	'STORAGE_WRITE_FAILED',
	'STORAGE_QUOTA_EXCEEDED',
	'LOG_PERSIST_FAILED',
	'LOG_EXPORT_FAILED',
	'LOG_ROTATION_FAILED',
	'UI_INCOMPATIBLE',
	'OPERATION_REPLAY_FAILED',
	'OPERATION_RESULT_UNKNOWN',
	'RECOVERY_CODE_INVALID',
	'RECOVERY_CODE_CONSUMED',
	'IMPORT_VALIDATION_FAILED',
	'MIGRATION_FAILED',
	'PROCESS_INTERRUPTED',
	'UNHANDLED_EXCEPTION',
	'UNKNOWN_ERROR',
];

describe('エラーコード定義', () => {
	it('要件 9.2 の全エラーコードを過不足なく定義している', () => {
		expect([...ERROR_CODES].sort()).toEqual([...REQUIRED_CODES].sort());
	});

	it('全エラーコードが定義済みのエラー分類に属する', () => {
		for (const code of ERROR_CODES) {
			expect(ERROR_CATEGORIES).toContain(ERROR_DEFINITIONS[code].category);
			expect(getErrorCategory(code)).toBe(ERROR_DEFINITIONS[code].category);
		}
	});

	it('代表的なエラーコードを機能領域に分類する', () => {
		expect(getErrorCategory('AUTH_TIMEOUT')).toBe('AUTH');
		expect(getErrorCategory('GRANT_EXPIRED')).toBe('AUTHORIZATION');
		expect(getErrorCategory('STORAGE_QUOTA_EXCEEDED')).toBe('STORAGE');
		expect(getErrorCategory('UNKNOWN_ERROR')).toBe('UNEXPECTED');
	});

	it('表示用メッセージのキーはエラーコードから導出され、コード自体とは別の値になる', () => {
		expect(getErrorMessageKey('AUTH_FAILED')).toBe('errors.AUTH_FAILED');
		expect(getErrorMessageKey('AUTH_FAILED')).not.toBe('AUTH_FAILED');
	});

	it('isErrorCode は定義済みコードだけを受け付ける', () => {
		expect(isErrorCode('AUTH_FAILED')).toBe(true);
		expect(isErrorCode('auth_failed')).toBe(false);
		expect(isErrorCode('NOT_DEFINED')).toBe(false);
		expect(isErrorCode('toString')).toBe(false);
		expect(isErrorCode(42)).toBe(false);
		expect(isErrorCode(undefined)).toBe(false);
	});
});
