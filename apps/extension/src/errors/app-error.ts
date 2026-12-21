import { type ErrorCategory, type ErrorCode, getErrorCategory } from '@/src/errors/error-codes';

/**
 * エラーコードを持つアプリケーション例外。
 * 各モジュールは失敗理由が分かる場合にこれを throw し、正規化時にコードを引き継がせる。
 */
export class AppError extends Error {
	readonly code: ErrorCode;
	readonly category: ErrorCategory;

	constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = 'AppError';
		this.code = code;
		this.category = getErrorCategory(code);
	}
}
