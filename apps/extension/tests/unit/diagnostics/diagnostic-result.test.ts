import {
	DiagnosticFindingSchema,
	summarizeDiagnosticStatus,
} from '@/src/diagnostics/diagnostic-result';
import { describe, expect, it } from 'vitest';

describe('summarizeDiagnosticStatus', () => {
	it('FAIL > WARN > UNKNOWN > PASS の順に最も深刻な結果を全体の結果にする', () => {
		expect(summarizeDiagnosticStatus(['PASS', 'PASS'])).toBe('PASS');
		expect(summarizeDiagnosticStatus(['PASS', 'UNKNOWN'])).toBe('UNKNOWN');
		expect(summarizeDiagnosticStatus(['UNKNOWN', 'WARN', 'PASS'])).toBe('WARN');
		expect(summarizeDiagnosticStatus(['WARN', 'FAIL', 'UNKNOWN'])).toBe('FAIL');
	});

	it('項目がない場合は判定できないため UNKNOWN にする', () => {
		expect(summarizeDiagnosticStatus([])).toBe('UNKNOWN');
	});
});

describe('DiagnosticFindingSchema', () => {
	it('定義済みの区分・理由・エラーコードだけを受け付ける', () => {
		expect(DiagnosticFindingSchema.safeParse({ status: 'PASS', reason: 'OK' }).success).toBe(true);
		expect(DiagnosticFindingSchema.safeParse({ status: 'OK', reason: 'OK' }).success).toBe(false);
		expect(
			DiagnosticFindingSchema.safeParse({ status: 'FAIL', reason: 'OK', errorCode: 'NOPE' })
				.success,
		).toBe(false);
		expect(
			DiagnosticFindingSchema.safeParse({ status: 'PASS', reason: 'OK', extra: 1 }).success,
		).toBe(false);
	});
});
