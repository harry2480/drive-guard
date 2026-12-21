import { type ErrorCode, type ErrorMessageKey, getErrorMessageKey } from '@/src/errors/error-codes';

/**
 * エラーの表示用メッセージ（日本語・英語）。
 * エラーコードとは分離し、メッセージキー（`errors.<コード>`）で引く（要件 9.1、NFR-007）。
 */
export const ERROR_MESSAGE_LOCALES = ['ja', 'en'] as const;

export type ErrorMessageLocale = (typeof ERROR_MESSAGE_LOCALES)[number];

export const ERROR_MESSAGES = {
	ja: {
		'errors.INIT_FAILED': '初期化に失敗しました。',
		'errors.ACCOUNT_UNRESOLVED': '操作中のアカウントを特定できませんでした。',
		'errors.ACCOUNT_MISMATCH': '操作中のアカウントが一致しません。',
		'errors.RESOURCE_UNRESOLVED': '操作対象を特定できませんでした。',
		'errors.RESOURCE_NOT_FOUND': '操作対象の情報を取得できませんでした。',
		'errors.RESOURCE_ACCESS_DENIED': '操作対象へのアクセスが拒否されました。',
		'errors.HIERARCHY_UNRESOLVED': '操作対象のフォルダ階層を特定できませんでした。',
		'errors.PROTECTION_UNKNOWN': '保護状態を判定できなかったため、操作を中止しました。',
		'errors.PROTECTION_BLOCKED': '保護対象のため、操作を遮断しました。',
		'errors.AUTH_FAILED': '認証に失敗しました。',
		'errors.AUTH_CANCELLED': '認証がキャンセルされました。',
		'errors.AUTH_TIMEOUT': '認証がタイムアウトしました。',
		'errors.AUTH_RATE_LIMITED': '認証の失敗が続いたため、しばらく待ってから再試行してください。',
		'errors.AUTHENTICATOR_UNAVAILABLE': '認証器を利用できません。',
		'errors.AUTH_VERIFICATION_FAILED': '認証結果を検証できませんでした。',
		'errors.GRANT_EXPIRED': '認証の有効期限が切れました。もう一度認証してください。',
		'errors.GRANT_CONSUMED': 'この認証はすでに使用されています。',
		'errors.GRANT_MISMATCH': '認証した操作と実行しようとした操作が一致しません。',
		'errors.GRANT_REPLAY_DETECTED': '認証の再利用を検知したため、操作を中止しました。',
		'errors.TARGET_CHANGED': '認証後に操作対象が変更されたため、操作を中止しました。',
		'errors.CONFIG_CHANGED': '認証後に保護設定が変更されたため、操作を中止しました。',
		'errors.API_UNAUTHORIZED': 'Google Drive API の認証に失敗しました。',
		'errors.API_FORBIDDEN': 'Google Drive API へのアクセスが拒否されました。',
		'errors.API_RATE_LIMITED': 'Google Drive API のレート制限に達しました。',
		'errors.API_TIMEOUT': 'Google Drive API の通信がタイムアウトしました。',
		'errors.API_REQUEST_FAILED': 'Google Drive API との通信に失敗しました。',
		'errors.STORAGE_READ_FAILED': '保存データの読み込みに失敗しました。',
		'errors.STORAGE_WRITE_FAILED': '保存データの書き込みに失敗しました。',
		'errors.STORAGE_QUOTA_EXCEEDED': '保存領域の容量が不足しています。',
		'errors.LOG_PERSIST_FAILED': 'ログの保存に失敗しました。',
		'errors.LOG_EXPORT_FAILED': 'ログの出力に失敗しました。',
		'errors.LOG_ROTATION_FAILED': '古いログの整理に失敗しました。',
		'errors.UI_INCOMPATIBLE': 'Google Drive の画面構成に対応できていません。',
		'errors.OPERATION_REPLAY_FAILED': '操作を再実行できませんでした。',
		'errors.OPERATION_RESULT_UNKNOWN': '操作の結果を確認できませんでした。',
		'errors.RECOVERY_CODE_INVALID': 'リカバリーコードが正しくありません。',
		'errors.RECOVERY_CODE_CONSUMED': 'このリカバリーコードはすでに使用されています。',
		'errors.IMPORT_VALIDATION_FAILED': 'インポートしたデータが正しくありません。',
		'errors.MIGRATION_FAILED': '保存データの移行に失敗しました。',
		'errors.PROCESS_INTERRUPTED': '処理が中断されました。',
		'errors.UNHANDLED_EXCEPTION': '予期しないエラーが発生しました。',
		'errors.UNKNOWN_ERROR': '不明なエラーが発生しました。',
	},
	en: {
		'errors.INIT_FAILED': 'Initialization failed.',
		'errors.ACCOUNT_UNRESOLVED': 'Could not identify the current account.',
		'errors.ACCOUNT_MISMATCH': 'The current account does not match.',
		'errors.RESOURCE_UNRESOLVED': 'Could not identify the target item.',
		'errors.RESOURCE_NOT_FOUND': 'Could not retrieve the target item.',
		'errors.RESOURCE_ACCESS_DENIED': 'Access to the target item was denied.',
		'errors.HIERARCHY_UNRESOLVED': 'Could not identify the folder hierarchy of the target item.',
		'errors.PROTECTION_UNKNOWN':
			'The operation was stopped because the protection status could not be determined.',
		'errors.PROTECTION_BLOCKED': 'The operation was blocked because the item is protected.',
		'errors.AUTH_FAILED': 'Authentication failed.',
		'errors.AUTH_CANCELLED': 'Authentication was cancelled.',
		'errors.AUTH_TIMEOUT': 'Authentication timed out.',
		'errors.AUTH_RATE_LIMITED': 'Too many failed attempts. Please wait and try again.',
		'errors.AUTHENTICATOR_UNAVAILABLE': 'The authenticator is not available.',
		'errors.AUTH_VERIFICATION_FAILED': 'Could not verify the authentication result.',
		'errors.GRANT_EXPIRED': 'The authentication has expired. Please authenticate again.',
		'errors.GRANT_CONSUMED': 'This authentication has already been used.',
		'errors.GRANT_MISMATCH': 'The authenticated operation does not match the requested operation.',
		'errors.GRANT_REPLAY_DETECTED':
			'The operation was stopped because reuse of an authentication was detected.',
		'errors.TARGET_CHANGED':
			'The operation was stopped because the target changed after authentication.',
		'errors.CONFIG_CHANGED':
			'The operation was stopped because protection settings changed after authentication.',
		'errors.API_UNAUTHORIZED': 'Google Drive API authentication failed.',
		'errors.API_FORBIDDEN': 'Access to the Google Drive API was denied.',
		'errors.API_RATE_LIMITED': 'The Google Drive API rate limit was reached.',
		'errors.API_TIMEOUT': 'The Google Drive API request timed out.',
		'errors.API_REQUEST_FAILED': 'Communication with the Google Drive API failed.',
		'errors.STORAGE_READ_FAILED': 'Failed to read saved data.',
		'errors.STORAGE_WRITE_FAILED': 'Failed to write saved data.',
		'errors.STORAGE_QUOTA_EXCEEDED': 'Not enough storage space.',
		'errors.LOG_PERSIST_FAILED': 'Failed to save logs.',
		'errors.LOG_EXPORT_FAILED': 'Failed to export logs.',
		'errors.LOG_ROTATION_FAILED': 'Failed to clean up old logs.',
		'errors.UI_INCOMPATIBLE': 'The current Google Drive layout is not supported.',
		'errors.OPERATION_REPLAY_FAILED': 'Could not run the operation again.',
		'errors.OPERATION_RESULT_UNKNOWN': 'Could not confirm the result of the operation.',
		'errors.RECOVERY_CODE_INVALID': 'The recovery code is incorrect.',
		'errors.RECOVERY_CODE_CONSUMED': 'This recovery code has already been used.',
		'errors.IMPORT_VALIDATION_FAILED': 'The imported data is invalid.',
		'errors.MIGRATION_FAILED': 'Failed to migrate saved data.',
		'errors.PROCESS_INTERRUPTED': 'The process was interrupted.',
		'errors.UNHANDLED_EXCEPTION': 'An unexpected error occurred.',
		'errors.UNKNOWN_ERROR': 'An unknown error occurred.',
	},
} as const satisfies Record<ErrorMessageLocale, Record<ErrorMessageKey, string>>;

export function getErrorMessage(code: ErrorCode, locale: ErrorMessageLocale): string {
	return ERROR_MESSAGES[locale][getErrorMessageKey(code)];
}
