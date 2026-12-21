import { z } from 'zod';

/** 保護状態（要件 5.2）。UNKNOWN を UNPROTECTED として扱ってはならない */
export const PROTECTION_STATUSES = ['DIRECT', 'INHERITED', 'UNPROTECTED', 'UNKNOWN'] as const;
export const ProtectionStatusSchema = z.enum(PROTECTION_STATUSES);
export type ProtectionStatus = z.infer<typeof ProtectionStatusSchema>;

/** 操作種別（要件 7.1） */
export const OPERATION_TYPES = [
	'TRASH',
	'PERMANENT_DELETE',
	'EMPTY_TRASH',
	'DELETE_SHARED_DRIVE',
	'MOVE',
	'TRANSFER_OWNERSHIP',
	'REMOVE_PROTECTION',
	'REDUCE_PROTECTION',
	'CHANGE_AUTH',
	'RESET_CONFIG',
	'DELETE_LOGS',
] as const;
export const OperationTypeSchema = z.enum(OPERATION_TYPES);
export type OperationType = z.infer<typeof OperationTypeSchema>;

/** 操作状態（要件 7.4） */
export const OPERATION_STATUSES = [
	'DETECTED',
	'BLOCKED_PENDING',
	'RESOLVING',
	'EVALUATING',
	'AUTH_REQUIRED',
	'AUTHENTICATING',
	'AUTHORIZED',
	'EXECUTING',
	'VERIFYING',
	'COMPLETED',
	'DENIED',
	'CANCELLED',
	'FAILED',
	'EXPIRED',
	'INTERRUPTED',
	'UNKNOWN',
] as const;
export const OperationStatusSchema = z.enum(OPERATION_STATUSES);
export type OperationStatus = z.infer<typeof OperationStatusSchema>;

/** 処理結果の種別（要件 FR-034）。成功が確認できない処理を SUCCESS にしない */
export const RESULT_TYPES = [
	'STARTED',
	'SUCCESS',
	'FAILURE',
	'BLOCKED',
	'CANCELLED',
	'TIMEOUT',
	'SKIPPED',
	'RETRYING',
	'INTERRUPTED',
	'UNKNOWN',
] as const;
export const ResultTypeSchema = z.enum(RESULT_TYPES);
export type ResultType = z.infer<typeof ResultTypeSchema>;

/** ログレベル（要件 8.3） */
export const LOG_LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'] as const;
export const LogLevelSchema = z.enum(LOG_LEVELS);
export type LogLevel = z.infer<typeof LogLevelSchema>;

/** ログ分類（要件 8.2） */
export const LOG_CATEGORIES = [
	'SYSTEM',
	'OPERATION',
	'PROTECTION',
	'AUTH',
	'AUTHORIZATION',
	'API',
	'STORAGE',
	'CONFIG',
	'SECURITY',
	'COMPATIBILITY',
	'PERFORMANCE',
	'RECOVERY',
	'UPDATE',
	'DIAGNOSTICS',
	'ERROR',
	'LOGGING',
] as const;
export const LogCategorySchema = z.enum(LOG_CATEGORIES);
export type LogCategory = z.infer<typeof LogCategorySchema>;

/** 保護対象のリソース種別（要件 12.2） */
export const RESOURCE_TYPES = ['file', 'folder', 'drive'] as const;
export const ResourceTypeSchema = z.enum(RESOURCE_TYPES);
export type ResourceType = z.infer<typeof ResourceTypeSchema>;

/** 保護範囲（要件 12.2）。self は指定リソースのみ、recursive は全子孫を含む */
export const PROTECTION_MODES = ['self', 'recursive'] as const;
export const ProtectionModeSchema = z.enum(PROTECTION_MODES);
export type ProtectionMode = z.infer<typeof ProtectionModeSchema>;

/** 保護対象の確認状態（要件 12.2） */
export const VERIFICATION_STATUSES = ['verified', 'unavailable', 'unknown'] as const;
export const VerificationStatusSchema = z.enum(VERIFICATION_STATUSES);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

/** アカウントの識別状態（要件 12.3） */
export const IDENTIFICATION_STATUSES = ['identified', 'unresolved'] as const;
export const IdentificationStatusSchema = z.enum(IDENTIFICATION_STATUSES);
export type IdentificationStatus = z.infer<typeof IdentificationStatusSchema>;

/** 認証情報の種別（要件 12.6） */
export const CREDENTIAL_TYPES = ['webauthn', 'password'] as const;
export const CredentialTypeSchema = z.enum(CREDENTIAL_TYPES);
export type CredentialType = z.infer<typeof CredentialTypeSchema>;
