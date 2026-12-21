import { z } from 'zod';
import { IdentifierSchema, TimestampSchema, UuidSchema } from '@/src/schemas/common';
import { OperationTypeSchema } from '@/src/schemas/enums';

/**
 * 操作単位の使い捨て認証許可（要件 12.5）。
 * 一時メモリにのみ保持し、永続的な復元対象に含めない（要件 12.1）。
 */
export const AuthorizationGrantSchema = z
	.object({
		id: UuidSchema,
		accountId: IdentifierSchema,
		resourceIds: z.array(IdentifierSchema).min(1),
		operation: OperationTypeSchema,
		tabId: z.int().nonnegative(),
		documentId: IdentifierSchema,
		operationId: UuidSchema,
		targetSnapshotHash: IdentifierSchema,
		policyRevision: z.int().nonnegative(),
		issuedAt: TimestampSchema,
		expiresAt: TimestampSchema,
		consumedAt: TimestampSchema.nullable(),
	})
	.superRefine((value, ctx) => {
		if (Date.parse(value.expiresAt) <= Date.parse(value.issuedAt)) {
			ctx.addIssue({
				code: 'custom',
				path: ['expiresAt'],
				message: 'expiresAt は issuedAt より後でなければならない',
			});
		}
	});
export type AuthorizationGrant = z.infer<typeof AuthorizationGrantSchema>;
