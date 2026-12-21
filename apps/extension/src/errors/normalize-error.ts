import { AppError } from '@/src/errors/app-error';
import {
	type ErrorCategory,
	type ErrorCode,
	type ErrorMessageKey,
	getErrorCategory,
	getErrorMessageKey,
} from '@/src/errors/error-codes';

/**
 * 任意の throw 値を正規化したエラー（FR-032）。
 * message・stack は生の値であり、ログ保存前に共通サニタイズ処理を通すこと。
 */
export type NormalizedError = {
	code: ErrorCode;
	category: ErrorCategory;
	/** 表示用メッセージのキー */
	messageKey: ErrorMessageKey;
	/** 開発者向けのエラーメッセージ */
	message: string;
	/** 元の例外名（Error 以外が throw された場合は null） */
	name: string | null;
	/** スタックトレース（取得できない場合は null） */
	stack: string | null;
};

export type NormalizeErrorOptions = {
	/** エラーコードを特定できない場合に使うコード。既定は UNKNOWN_ERROR */
	fallbackCode?: ErrorCode;
};

/** 例外名だけで意味が一意に決まるものに限り、エラーコードへ対応付ける */
const ERROR_NAME_TO_CODE: ReadonlyMap<string, ErrorCode> = new Map([
	['QuotaExceededError', 'STORAGE_QUOTA_EXCEEDED'],
]);

export function normalizeError(
	value: unknown,
	options: NormalizeErrorOptions = {},
): NormalizedError {
	const fallbackCode = options.fallbackCode ?? 'UNKNOWN_ERROR';

	if (value instanceof AppError) {
		return build(value.code, value.message, value.name, value.stack);
	}

	// DOMException も Error を継承するため、ここで扱う
	if (value instanceof Error) {
		const code = ERROR_NAME_TO_CODE.get(value.name) ?? fallbackCode;
		return build(code, value.message, value.name, value.stack);
	}

	if (typeof value === 'string') {
		return build(fallbackCode, value, null, undefined);
	}

	// chrome.runtime.lastError のように message だけを持つオブジェクト
	if (isMessageObject(value)) {
		return build(fallbackCode, value.message, null, undefined);
	}

	// 中身に機密情報が含まれうるため、不明値は型名だけを記録する
	return build(fallbackCode, `Non-error value thrown: ${describeType(value)}`, null, undefined);
}

function build(
	code: ErrorCode,
	message: string,
	name: string | null,
	stack: string | undefined,
): NormalizedError {
	return {
		code,
		category: getErrorCategory(code),
		messageKey: getErrorMessageKey(code),
		message: message === '' ? code : message,
		name,
		stack: stack ?? null,
	};
}

function isMessageObject(value: unknown): value is { message: string } {
	return (
		typeof value === 'object' &&
		value !== null &&
		'message' in value &&
		typeof value.message === 'string'
	);
}

function describeType(value: unknown): string {
	if (value === null) return 'null';
	if (Array.isArray(value)) return 'array';
	return typeof value;
}
