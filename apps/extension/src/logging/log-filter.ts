import { z } from 'zod';
import { TimestampSchema } from '@/src/schemas/common';
import {
	LogCategorySchema,
	LogLevelSchema,
	OperationTypeSchema,
	ResultTypeSchema,
} from '@/src/schemas/enums';
import type { LogEntry } from '@/src/schemas/log-entry';

/**
 * ログ検索・絞り込み条件（要件 FR-038）。
 *
 * すべての条件は省略可能で、指定した条件をすべて満たすログだけを返す（AND）。
 * 日時は UTC の ISO 8601 文字列で指定し、from・to とも境界を含む。
 * 文字列条件の前後の空白は無視し、空文字は未指定として扱う。
 * この条件は表示のためだけに使い、ログの記録には影響しない（要件 8.3、AC-069）。
 */
const OptionalTextSchema = z
	.string()
	.trim()
	.transform((value) => (value === '' ? undefined : value))
	.optional();

export const LogSearchFilterSchema = z
	.object({
		from: TimestampSchema.optional(),
		to: TimestampSchema.optional(),
		level: LogLevelSchema.optional(),
		category: LogCategorySchema.optional(),
		accountId: OptionalTextSchema,
		resourceId: OptionalTextSchema,
		traceId: OptionalTextSchema,
		spanId: OptionalTextSchema,
		operation: OperationTypeSchema.optional(),
		result: ResultTypeSchema.optional(),
		errorCode: OptionalTextSchema,
		module: OptionalTextSchema,
		keyword: OptionalTextSchema,
	})
	.refine((filter) => !(filter.from && filter.to && filter.from > filter.to), {
		message: 'from must not be later than to',
		path: ['to'],
	});

export type LogSearchFilter = z.infer<typeof LogSearchFilterSchema>;

/** フリーワード検索の対象にする項目 */
const keywordTargets = (entry: LogEntry): readonly (string | null)[] => [
	entry.message,
	entry.event,
	entry.module,
	entry.errorCode,
	entry.errorMessage,
	entry.accountId,
	entry.traceId,
	entry.spanId,
	entry.operationId,
	...entry.resourceIds,
];

/**
 * ログが条件をすべて満たすかを判定する（副作用なし）。
 * フリーワードは大文字・小文字を区別せず、メッセージ・イベント名・エラー情報・各種 ID の部分一致で判定する。
 */
export const matchesLogFilter = (entry: LogEntry, filter: LogSearchFilter): boolean => {
	if (filter.from !== undefined && entry.timestamp < filter.from) return false;
	if (filter.to !== undefined && entry.timestamp > filter.to) return false;
	if (filter.level !== undefined && entry.level !== filter.level) return false;
	if (filter.category !== undefined && entry.category !== filter.category) return false;
	if (filter.accountId !== undefined && entry.accountId !== filter.accountId) return false;
	if (filter.resourceId !== undefined && !entry.resourceIds.includes(filter.resourceId)) {
		return false;
	}
	if (filter.traceId !== undefined && entry.traceId !== filter.traceId) return false;
	if (filter.spanId !== undefined && entry.spanId !== filter.spanId) return false;
	if (filter.operation !== undefined && entry.operation !== filter.operation) return false;
	if (filter.result !== undefined && entry.result !== filter.result) return false;
	if (filter.errorCode !== undefined && entry.errorCode !== filter.errorCode) return false;
	if (filter.module !== undefined && entry.module !== filter.module) return false;
	if (filter.keyword !== undefined) {
		const keyword = filter.keyword.toLowerCase();
		return keywordTargets(entry).some(
			(value) => value !== null && value.toLowerCase().includes(keyword),
		);
	}
	return true;
};
