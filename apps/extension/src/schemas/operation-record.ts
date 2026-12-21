import { z } from 'zod';
import { IdentifierSchema, TimestampSchema, UuidSchema } from '@/src/schemas/common';
import { OperationStatusSchema, OperationTypeSchema, ResultTypeSchema } from '@/src/schemas/enums';

/** 操作記録（要件 12.8）。処理中断の検知と操作結果の追跡に使う */
export const OperationRecordSchema = z.object({
	id: UuidSchema,
	traceId: UuidSchema,
	accountId: IdentifierSchema.nullable(),
	operation: OperationTypeSchema,
	resourceIds: z.array(IdentifierSchema),
	status: OperationStatusSchema,
	startedAt: TimestampSchema,
	completedAt: TimestampSchema.nullable(),
	lastUpdatedAt: TimestampSchema,
	result: ResultTypeSchema.nullable(),
});
export type OperationRecord = z.infer<typeof OperationRecordSchema>;
