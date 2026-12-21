import { z } from 'zod';
import { IdentifierSchema, TimestampSchema } from '@/src/schemas/common';

/** 画面から取得したリソースのメタデータ（要件 12.4） */
export const ResourceMetadataSchema = z.object({
	accountId: IdentifierSchema,
	resourceId: IdentifierSchema,
	name: z.string(),
	mimeType: z.string(),
	parentIds: z.array(IdentifierSchema),
	driveId: IdentifierSchema.nullable(),
	trashed: z.boolean(),
	observedAt: TimestampSchema,
});
export type ResourceMetadata = z.infer<typeof ResourceMetadataSchema>;
