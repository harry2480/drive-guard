import { z } from 'zod';
import { IdentifierSchema, TimestampSchema, UuidSchema } from '@/src/schemas/common';
import {
	ProtectionModeSchema,
	ResourceTypeSchema,
	VerificationStatusSchema,
} from '@/src/schemas/enums';

/** 保護対象（要件 12.2） */
export const ProtectedResourceSchema = z
	.object({
		id: UuidSchema,
		accountId: IdentifierSchema,
		resourceId: IdentifierSchema,
		resourceType: ResourceTypeSchema,
		protectionMode: ProtectionModeSchema,
		displayName: z.string(),
		createdAt: TimestampSchema,
		updatedAt: TimestampSchema,
		lastVerifiedAt: TimestampSchema.nullable(),
		verificationStatus: VerificationStatusSchema,
		ancestorIds: z.array(IdentifierSchema),
		ancestorsComplete: z.boolean(),
		ancestorsRecordedAt: TimestampSchema.nullable(),
	})
	.superRefine((value, ctx) => {
		// 保護単位（要件 5.1）: ファイルは指定ファイルのみ、共有ドライブは全所属リソースを保護する
		if (value.resourceType === 'file' && value.protectionMode !== 'self') {
			ctx.addIssue({
				code: 'custom',
				path: ['protectionMode'],
				message: 'ファイルの保護範囲は self のみ指定できる',
			});
		}
		if (value.resourceType === 'drive' && value.protectionMode !== 'recursive') {
			ctx.addIssue({
				code: 'custom',
				path: ['protectionMode'],
				message: '共有ドライブの保護範囲は recursive のみ指定できる',
			});
		}
	});
export type ProtectedResource = z.infer<typeof ProtectedResourceSchema>;

const ProtectedResourceKeyInputSchema = z.object({
	accountId: IdentifierSchema,
	resourceType: ResourceTypeSchema,
	resourceId: IdentifierSchema,
});
export type ProtectedResourceKeyInput = z.infer<typeof ProtectedResourceKeyInputSchema>;

/**
 * 保護対象の一意キー（accountId・resourceType・resourceId の組み合わせ、要件 12.2）を生成する。
 * 各要素を URI エンコードして `:` で連結するため、要素に `:` を含んでもキーが衝突しない。
 * 入力が不正な場合は ZodError を投げる（不正なキーで保護対象を照合しない）。
 */
export function createProtectedResourceKey(input: ProtectedResourceKeyInput): string {
	const { accountId, resourceType, resourceId } = ProtectedResourceKeyInputSchema.parse(input);
	return [accountId, resourceType, resourceId].map(encodeURIComponent).join(':');
}
