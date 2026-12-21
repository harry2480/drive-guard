import { evaluateDeletionUnderLogFailure } from '@/src/logging/log-failure-policy';
import { describe, expect, it } from 'vitest';

describe('evaluateDeletionUnderLogFailure', () => {
	it('ログ保存が正常なら通常の保護判定に従う', () => {
		expect(evaluateDeletionUnderLogFailure('HEALTHY', 'DIRECT')).toBe('UNRESTRICTED');
		expect(evaluateDeletionUnderLogFailure('HEALTHY', 'UNKNOWN')).toBe('UNRESTRICTED');
	});

	it.each(['DEGRADED', 'ERROR'] as const)(
		'%s のとき保護対象・判定不能の削除を拒否する',
		(health) => {
			expect(evaluateDeletionUnderLogFailure(health, 'DIRECT')).toBe('DENY');
			expect(evaluateDeletionUnderLogFailure(health, 'INHERITED')).toBe('DENY');
			expect(evaluateDeletionUnderLogFailure(health, 'UNKNOWN')).toBe('DENY');
		},
	);

	it.each(['DEGRADED', 'ERROR'] as const)(
		'%s のとき非保護と確定した操作は警告付きで継続できる',
		(health) => {
			expect(evaluateDeletionUnderLogFailure(health, 'UNPROTECTED')).toBe('ALLOW_WITH_WARNING');
		},
	);
});
