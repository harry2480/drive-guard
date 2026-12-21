import { z } from 'zod';
import { IdentifierSchema, UuidSchema } from '@/src/schemas/common';
import { OperationTypeSchema } from '@/src/schemas/enums';

/**
 * 認証許可を紐付ける操作の文脈（要件 FR-013、12.5）。
 *
 * 発行時は認証した操作の文脈、消費時は実行しようとしている操作の文脈を渡し、
 * すべての項目が一致する場合のみ許可を消費できる（要件 FR-014）。
 * 外部（メッセージ・DOM 由来）の値を含むため、使う前に必ず Zod で検証する。
 */
export const GrantBindingSchema = z.object({
	accountId: IdentifierSchema,
	resourceIds: z.array(IdentifierSchema).min(1),
	operation: OperationTypeSchema,
	tabId: z.int().nonnegative(),
	documentId: IdentifierSchema,
	operationId: UuidSchema,
	targetSnapshotHash: IdentifierSchema,
	policyRevision: z.int().nonnegative(),
});
export type GrantBinding = z.infer<typeof GrantBindingSchema>;

/** 照合する項目。不一致の理由としてログに残す */
export type GrantBindingField = keyof GrantBinding;

/** 対象リソースID集合を、順序と重複に依存しない形に正規化する */
export const normalizeResourceIds = (resourceIds: readonly string[]): string[] =>
	[...new Set(resourceIds)].sort();

const sameResourceSet = (a: readonly string[], b: readonly string[]): boolean => {
	const left = normalizeResourceIds(a);
	const right = normalizeResourceIds(b);
	return left.length === right.length && left.every((id, index) => id === right[index]);
};

/**
 * 発行時の文脈と消費時の文脈を比較し、一致しない項目の一覧を返す（空なら一致）。
 * 副作用のない純粋関数。
 */
export const findBindingMismatches = (
	granted: GrantBinding,
	requested: GrantBinding,
): GrantBindingField[] => {
	const mismatches: GrantBindingField[] = [];
	const scalarFields = [
		'accountId',
		'operation',
		'tabId',
		'documentId',
		'operationId',
		'targetSnapshotHash',
		'policyRevision',
	] as const satisfies readonly GrantBindingField[];
	for (const field of scalarFields) {
		if (granted[field] !== requested[field]) {
			mismatches.push(field);
		}
	}
	if (!sameResourceSet(granted.resourceIds, requested.resourceIds)) {
		mismatches.push('resourceIds');
	}
	return mismatches;
};
