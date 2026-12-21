import {
	LogCategorySchema,
	LogLevelSchema,
	OperationStatusSchema,
	OperationTypeSchema,
	ProtectionStatusSchema,
	ResultTypeSchema,
} from '@/src/schemas/enums';
import { describe, expect, it } from 'vitest';

describe('列挙型', () => {
	it('保護状態は要件 5.2 の4種類', () => {
		expect(ProtectionStatusSchema.options).toEqual([
			'DIRECT',
			'INHERITED',
			'UNPROTECTED',
			'UNKNOWN',
		]);
	});

	it('操作種別は要件 7.1 の11種類', () => {
		expect(OperationTypeSchema.options).toHaveLength(11);
		expect(OperationTypeSchema.options).toContain('DELETE_SHARED_DRIVE');
	});

	it('操作状態は要件 7.4 の16種類', () => {
		expect(OperationStatusSchema.options).toHaveLength(16);
		expect(OperationStatusSchema.options).toContain('BLOCKED_PENDING');
	});

	it('結果種別は要件 FR-034 の10種類', () => {
		expect(ResultTypeSchema.options).toHaveLength(10);
		expect(ResultTypeSchema.options).toContain('INTERRUPTED');
	});

	it('ログレベルは要件 8.3 の5種類', () => {
		expect(LogLevelSchema.options).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL']);
	});

	it('ログ分類は要件 8.2 の16種類', () => {
		expect(LogCategorySchema.options).toHaveLength(16);
		expect(LogCategorySchema.options).toContain('LOGGING');
	});

	it('定義外の値と大文字小文字の違う値を受け付けない', () => {
		expect(ProtectionStatusSchema.safeParse('PROTECTED').success).toBe(false);
		expect(OperationTypeSchema.safeParse('trash').success).toBe(false);
		expect(ResultTypeSchema.safeParse(undefined).success).toBe(false);
	});
});
