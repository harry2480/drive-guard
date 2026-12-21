import { RecoveryCodeSchema } from '@/src/schemas/recovery-code';
import { describe, expect, it } from 'vitest';
import { T0, T1, UUID_1 } from './fixtures';

const valid = { id: UUID_1, codeHash: 'dummy-hash', createdAt: T0, consumedAt: null };

describe('RecoveryCodeSchema', () => {
	it('未使用・使用済みのリカバリーコードを受け付ける', () => {
		expect(RecoveryCodeSchema.safeParse(valid).success).toBe(true);
		expect(RecoveryCodeSchema.safeParse({ ...valid, consumedAt: T1 }).success).toBe(true);
	});

	it('空のハッシュと不正な consumedAt を拒否する', () => {
		expect(RecoveryCodeSchema.safeParse({ ...valid, codeHash: '' }).success).toBe(false);
		expect(RecoveryCodeSchema.safeParse({ ...valid, consumedAt: 'yesterday' }).success).toBe(false);
	});
});
