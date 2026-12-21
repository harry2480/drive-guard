import { isSensitiveKey, sanitizeText } from '@/src/logging/sanitize';

/**
 * ログの追加コンテキスト（LogEntry.context）を許可リストに基づいて構築する（要件 FR-045）。
 * 許可リストにないキー、機密情報を指すキー、プリミティブ以外の値は記録しない。
 */

type LogContextPrimitive = string | number | boolean | null;

export type LogContextValue = LogContextPrimitive | readonly LogContextPrimitive[];

export type LogContext = Readonly<Record<string, LogContextValue>>;

export const MAX_CONTEXT_STRING_LENGTH = 500;
export const MAX_CONTEXT_ARRAY_LENGTH = 50;

const toPrimitive = (value: unknown): LogContextPrimitive | undefined => {
	if (value === null || typeof value === 'boolean') {
		return value;
	}
	if (typeof value === 'number') {
		return Number.isFinite(value) ? value : undefined;
	}
	if (typeof value === 'string') {
		return sanitizeText(value, MAX_CONTEXT_STRING_LENGTH);
	}
	return undefined;
};

const toContextValue = (value: unknown): LogContextValue | undefined => {
	if (!Array.isArray(value)) {
		return toPrimitive(value);
	}
	const items: LogContextPrimitive[] = [];
	for (const item of value.slice(0, MAX_CONTEXT_ARRAY_LENGTH)) {
		const primitive = toPrimitive(item);
		if (primitive !== undefined) {
			items.push(primitive);
		}
	}
	return items;
};

/**
 * `source` から `allowedKeys` に含まれるキーだけを取り出し、値をサニタイズしたコンテキストを返す。
 * 許可リストに機密キーが含まれていても除外する（多層防御）。
 * 入れ子のオブジェクト・関数・undefined・非有限数は記録しない。
 */
export const buildLogContext = (
	source: Readonly<Record<string, unknown>>,
	allowedKeys: readonly string[],
): LogContext => {
	const entries: [string, LogContextValue][] = [];
	for (const key of allowedKeys) {
		if (isSensitiveKey(key) || !Object.hasOwn(source, key)) {
			continue;
		}
		const value = toContextValue(source[key]);
		if (value !== undefined) {
			entries.push([key, value]);
		}
	}
	// Object.fromEntries は __proto__ 等のキーでもプロトタイプを書き換えない
	return Object.fromEntries(entries);
};
