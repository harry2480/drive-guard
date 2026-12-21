import { AppError } from '@/src/errors/app-error';
import { normalizeError } from '@/src/errors/normalize-error';
import type { ZodError } from 'zod';

/**
 * 保存済みデータがスキーマに合わない（破損・想定外の形式）ことを表すエラー（要件 12.10）。
 * 読み込み失敗として扱い、呼び出し側は削除を許可しない。
 */
export class StorageIntegrityError extends AppError {
	/** スキーマに合わなかったフィールドのパス。値は機密情報を含みうるため保持しない */
	readonly issuePaths: readonly string[];

	constructor(target: string, error: ZodError) {
		const issuePaths = error.issues.map((issue) => issue.path.join('.') || '(root)');
		super('STORAGE_READ_FAILED', `Invalid stored data in ${target}: ${issuePaths.join(', ')}`);
		this.name = 'StorageIntegrityError';
		this.issuePaths = issuePaths;
	}
}

/** chrome.storage の容量超過エラーは `QUOTA_BYTES` 等を含むメッセージで返る */
const CHROME_QUOTA_MESSAGE = /QUOTA_BYTES|quota exceeded/i;

/**
 * ストレージ処理で発生した任意の例外を AppError に変換する。
 * 容量不足は STORAGE_QUOTA_EXCEEDED、それ以外で コードを特定できないものは fallbackCode にする。
 * 元の例外は cause に残す。
 */
export function toStorageError(
	error: unknown,
	fallbackCode: 'STORAGE_READ_FAILED' | 'STORAGE_WRITE_FAILED' | 'MIGRATION_FAILED',
): AppError {
	if (error instanceof AppError) {
		return error;
	}
	const normalized = normalizeError(error, { fallbackCode });
	const code =
		normalized.code === fallbackCode && CHROME_QUOTA_MESSAGE.test(normalized.message)
			? 'STORAGE_QUOTA_EXCEEDED'
			: normalized.code;
	return new AppError(code, normalized.message, { cause: error });
}
