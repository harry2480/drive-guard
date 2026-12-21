/**
 * 標準エラーコードの単一定義（要件 9章、FR-032、NFR-005）。
 *
 * エラーコードはプログラムによる判定に使う固定文字列で、表示用メッセージとは分離する。
 * 表示用メッセージは `error-messages.ts` でメッセージキーごとに定義する。
 */

/** エラー分類。エラーコードが属する機能領域を表す */
export const ERROR_CATEGORIES = [
	'SYSTEM',
	'ACCOUNT',
	'RESOURCE',
	'PROTECTION',
	'AUTH',
	'AUTHORIZATION',
	'OPERATION',
	'CONFIG',
	'API',
	'STORAGE',
	'LOGGING',
	'COMPATIBILITY',
	'RECOVERY',
	'UPDATE',
	'UNEXPECTED',
] as const;

export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

/** エラーコードごとの定義。キーが要件 9.2 の標準エラーコード */
export const ERROR_DEFINITIONS = {
	INIT_FAILED: { category: 'SYSTEM' },
	ACCOUNT_UNRESOLVED: { category: 'ACCOUNT' },
	ACCOUNT_MISMATCH: { category: 'ACCOUNT' },
	RESOURCE_UNRESOLVED: { category: 'RESOURCE' },
	RESOURCE_NOT_FOUND: { category: 'RESOURCE' },
	RESOURCE_ACCESS_DENIED: { category: 'RESOURCE' },
	HIERARCHY_UNRESOLVED: { category: 'RESOURCE' },
	PROTECTION_UNKNOWN: { category: 'PROTECTION' },
	PROTECTION_BLOCKED: { category: 'PROTECTION' },
	AUTH_FAILED: { category: 'AUTH' },
	AUTH_CANCELLED: { category: 'AUTH' },
	AUTH_TIMEOUT: { category: 'AUTH' },
	AUTH_RATE_LIMITED: { category: 'AUTH' },
	AUTHENTICATOR_UNAVAILABLE: { category: 'AUTH' },
	AUTH_VERIFICATION_FAILED: { category: 'AUTH' },
	GRANT_EXPIRED: { category: 'AUTHORIZATION' },
	GRANT_CONSUMED: { category: 'AUTHORIZATION' },
	GRANT_MISMATCH: { category: 'AUTHORIZATION' },
	GRANT_REPLAY_DETECTED: { category: 'AUTHORIZATION' },
	TARGET_CHANGED: { category: 'OPERATION' },
	CONFIG_CHANGED: { category: 'CONFIG' },
	API_UNAUTHORIZED: { category: 'API' },
	API_FORBIDDEN: { category: 'API' },
	API_RATE_LIMITED: { category: 'API' },
	API_TIMEOUT: { category: 'API' },
	API_REQUEST_FAILED: { category: 'API' },
	STORAGE_READ_FAILED: { category: 'STORAGE' },
	STORAGE_WRITE_FAILED: { category: 'STORAGE' },
	STORAGE_QUOTA_EXCEEDED: { category: 'STORAGE' },
	LOG_PERSIST_FAILED: { category: 'LOGGING' },
	LOG_EXPORT_FAILED: { category: 'LOGGING' },
	LOG_ROTATION_FAILED: { category: 'LOGGING' },
	UI_INCOMPATIBLE: { category: 'COMPATIBILITY' },
	OPERATION_REPLAY_FAILED: { category: 'OPERATION' },
	OPERATION_RESULT_UNKNOWN: { category: 'OPERATION' },
	RECOVERY_CODE_INVALID: { category: 'RECOVERY' },
	RECOVERY_CODE_CONSUMED: { category: 'RECOVERY' },
	IMPORT_VALIDATION_FAILED: { category: 'CONFIG' },
	MIGRATION_FAILED: { category: 'UPDATE' },
	PROCESS_INTERRUPTED: { category: 'SYSTEM' },
	UNHANDLED_EXCEPTION: { category: 'UNEXPECTED' },
	UNKNOWN_ERROR: { category: 'UNEXPECTED' },
} as const satisfies Record<string, { category: ErrorCategory }>;

export type ErrorCode = keyof typeof ERROR_DEFINITIONS;

/** 全エラーコードの一覧（定義順） */
export const ERROR_CODES = Object.keys(ERROR_DEFINITIONS) as ErrorCode[];

/** 表示用メッセージを引くためのキー */
export type ErrorMessageKey = `errors.${ErrorCode}`;

export function isErrorCode(value: unknown): value is ErrorCode {
	return typeof value === 'string' && Object.hasOwn(ERROR_DEFINITIONS, value);
}

export function getErrorCategory(code: ErrorCode): ErrorCategory {
	return ERROR_DEFINITIONS[code].category;
}

export function getErrorMessageKey(code: ErrorCode): ErrorMessageKey {
	return `errors.${code}`;
}
