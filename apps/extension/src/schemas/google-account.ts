import { z } from 'zod';
import { IdentifierSchema, TimestampSchema } from '@/src/schemas/common';
import { IdentificationStatusSchema } from '@/src/schemas/enums';

/**
 * Google アカウント（要件 12.3）。画面情報から識別する。
 * identificationStatus が unresolved の場合、検知した削除操作を許可しない（FR-021）。
 */
export const GoogleAccountSchema = z.object({
	id: IdentifierSchema,
	email: z.email(),
	displayName: z.string().nullable(),
	firstSeenAt: TimestampSchema,
	lastVerifiedAt: TimestampSchema.nullable(),
	identificationStatus: IdentificationStatusSchema,
});
export type GoogleAccount = z.infer<typeof GoogleAccountSchema>;
