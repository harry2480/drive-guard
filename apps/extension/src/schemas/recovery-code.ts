import { z } from 'zod';
import { IdentifierSchema, TimestampSchema, UuidSchema } from '@/src/schemas/common';

/** リカバリーコード（要件 12.7）。平文のコードは保存せず、検証用ハッシュのみを保持する */
export const RecoveryCodeSchema = z.object({
	id: UuidSchema,
	codeHash: IdentifierSchema,
	createdAt: TimestampSchema,
	consumedAt: TimestampSchema.nullable(),
});
export type RecoveryCode = z.infer<typeof RecoveryCodeSchema>;
