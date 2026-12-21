import { z } from 'zod';
import { IdentifierSchema, TimestampSchema, UuidSchema } from '@/src/schemas/common';
import {
	LogCategorySchema,
	LogLevelSchema,
	OperationTypeSchema,
	ResultTypeSchema,
} from '@/src/schemas/enums';

/** 構造化ログ（要件 12.9）。日時は UTC で保存する（要件 FR-035） */
export const LogEntrySchema = z.object({
	id: UuidSchema,
	schemaVersion: z.int().positive(),
	timestamp: TimestampSchema,
	level: LogLevelSchema,
	category: LogCategorySchema,
	event: IdentifierSchema,
	message: z.string(),
	module: IdentifierSchema,
	traceId: UuidSchema.nullable(),
	spanId: UuidSchema.nullable(),
	parentSpanId: UuidSchema.nullable(),
	operationId: UuidSchema.nullable(),
	accountId: IdentifierSchema.nullable(),
	resourceIds: z.array(IdentifierSchema),
	operation: OperationTypeSchema.nullable(),
	result: ResultTypeSchema,
	durationMs: z.number().nonnegative().nullable(),
	errorCode: z.string().nullable(),
	errorMessage: z.string().nullable(),
	stackTrace: z.string().nullable(),
	extensionVersion: IdentifierSchema,
	context: z.record(z.string(), z.unknown()),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;
