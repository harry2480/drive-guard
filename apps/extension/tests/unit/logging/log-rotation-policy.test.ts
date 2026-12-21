import {
	computeOverflow,
	createOverflowSelection,
	DEFAULT_LOG_ROTATION_LIMITS,
	getRetentionCutoff,
	getRotationTier,
	hasOverflow,
	isNearCapacity,
} from '@/src/logging/log-rotation-policy';
import { describe, expect, it } from 'vitest';

const limits = { retentionMs: 1000, maxCount: 10, maxBytes: 100 };

describe('log-rotation-policy', () => {
	it('要件 FR-035 の上限値（90日・100,000件・100MB）を既定値にする', () => {
		expect(DEFAULT_LOG_ROTATION_LIMITS).toEqual({
			retentionMs: 90 * 24 * 60 * 60 * 1000,
			maxCount: 100_000,
			maxBytes: 100 * 1024 * 1024,
		});
	});

	describe('getRotationTier', () => {
		it('DEBUG〜ERROR はレベルごとの区分になる', () => {
			expect(getRotationTier({ level: 'DEBUG', category: 'SYSTEM' })).toBe('DEBUG');
			expect(getRotationTier({ level: 'INFO', category: 'OPERATION' })).toBe('INFO');
			expect(getRotationTier({ level: 'WARN', category: 'AUTH' })).toBe('WARN');
			expect(getRotationTier({ level: 'ERROR', category: 'STORAGE' })).toBe('ERROR');
		});

		it('FATAL とセキュリティ関連ログはレベルにかかわらず最後に削除する区分になる', () => {
			expect(getRotationTier({ level: 'FATAL', category: 'SYSTEM' })).toBe('PROTECTED');
			expect(getRotationTier({ level: 'DEBUG', category: 'SECURITY' })).toBe('PROTECTED');
			expect(getRotationTier({ level: 'INFO', category: 'SECURITY' })).toBe('PROTECTED');
		});
	});

	it('保持期間の境界を注入した時刻から UTC の ISO 文字列で求める', () => {
		const now = Date.parse('2026-04-01T00:00:00.000Z');
		expect(getRetentionCutoff(now, DEFAULT_LOG_ROTATION_LIMITS)).toBe('2026-01-01T00:00:00.000Z');
	});

	describe('computeOverflow / hasOverflow', () => {
		it('上限以下なら超過なし', () => {
			const overflow = computeOverflow({ count: 10, bytes: 100 }, limits);
			expect(overflow).toEqual({ excessCount: 0, excessBytes: 0 });
			expect(hasOverflow(overflow)).toBe(false);
		});

		it('件数・容量の超過分を返す', () => {
			const overflow = computeOverflow({ count: 12, bytes: 130 }, limits);
			expect(overflow).toEqual({ excessCount: 2, excessBytes: 30 });
			expect(hasOverflow(overflow)).toBe(true);
		});
	});

	describe('isNearCapacity', () => {
		it('件数または容量が上限の90%以上なら上限接近とする', () => {
			expect(isNearCapacity({ count: 8, bytes: 89 }, limits)).toBe(false);
			expect(isNearCapacity({ count: 9, bytes: 0 }, limits)).toBe(true);
			expect(isNearCapacity({ count: 0, bytes: 90 }, limits)).toBe(true);
		});

		it('割合を指定できる', () => {
			expect(isNearCapacity({ count: 5, bytes: 0 }, limits, 0.5)).toBe(true);
		});
	});

	describe('createOverflowSelection', () => {
		const candidate = (id: string, sizeBytes: number) =>
			({ id, level: 'INFO', category: 'SYSTEM', sizeBytes }) as const;

		it('件数と容量の両方の超過分を満たすまで選ぶ', () => {
			const selection = createOverflowSelection({ excessCount: 1, excessBytes: 25 });
			expect(selection.isSatisfied()).toBe(false);
			selection.take(candidate('a', 10));
			expect(selection.isSatisfied()).toBe(false);
			selection.take(candidate('b', 10));
			expect(selection.isSatisfied()).toBe(false);
			selection.take(candidate('c', 10));
			expect(selection.isSatisfied()).toBe(true);
			expect(selection.selectedIds).toEqual(['a', 'b', 'c']);
			expect(selection.selectedByTier.INFO).toBe(3);
		});

		it('超過がなければ最初から満たされている', () => {
			expect(createOverflowSelection({ excessCount: 0, excessBytes: 0 }).isSatisfied()).toBe(true);
		});
	});
});
