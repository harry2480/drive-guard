import { OperationRecordSchema, type OperationRecord } from '@/src/schemas/operation-record';
import { describe, expect, it } from 'vitest';
import { T0, T1, UUID_1, UUID_2 } from './fixtures';

const valid: OperationRecord = {
	id: UUID_1,
	traceId: UUID_2,
	accountId: null,
	operation: 'PERMANENT_DELETE',
	resourceIds: ['file-1', 'file-2'],
	status: 'EVALUATING',
	startedAt: T0,
	completedAt: null,
	lastUpdatedAt: T1,
	result: null,
};

describe('OperationRecordSchema', () => {
	it('処理中・完了済みの操作記録を受け付ける', () => {
		expect(OperationRecordSchema.parse(valid)).toEqual(valid);
		expect(
			OperationRecordSchema.safeParse({
				...valid,
				accountId: 'account-1',
				status: 'COMPLETED',
				completedAt: T1,
				result: 'SUCCESS',
			}).success,
		).toBe(true);
	});

	it('定義外の status・result と UUID でない traceId を拒否する', () => {
		expect(OperationRecordSchema.safeParse({ ...valid, status: 'DONE' }).success).toBe(false);
		expect(OperationRecordSchema.safeParse({ ...valid, result: 'OK' }).success).toBe(false);
		expect(OperationRecordSchema.safeParse({ ...valid, traceId: 'trace' }).success).toBe(false);
	});
});
