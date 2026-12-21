import { describe, expect, it } from 'vitest';
import { assessReportedResult, REPORTED_RESULT_METHOD } from '@/src/operations/reported-result';

const assess = (
	result: Parameters<typeof assessReportedResult>[0]['report']['result'],
	options: { resourceIds?: string[]; sameDocument?: boolean } = {},
) =>
	assessReportedResult({
		expectedResourceIds: ['a', 'b'],
		sameDocument: options.sameDocument ?? true,
		report: { result, resourceIds: options.resourceIds ?? ['a', 'b'] },
	});

describe('assessReportedResult', () => {
	it('同じドキュメントから全対象の成功が報告された場合だけ完了とする', () => {
		expect(assess('SUCCESS')).toMatchObject({
			status: 'COMPLETED',
			result: 'SUCCESS',
			errorCode: null,
			verificationMethod: REPORTED_RESULT_METHOD,
		});
	});

	it('証拠が足りない成功の報告は確認不能にする（FR-034）', () => {
		for (const outcome of [
			assess('SUCCESS', { resourceIds: ['a'] }),
			assess('SUCCESS', { sameDocument: false }),
		]) {
			expect(outcome).toMatchObject({
				status: 'UNKNOWN',
				result: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
			});
		}
	});

	it('失敗・キャンセル・その他の報告を区別して記録する', () => {
		expect(assess('FAILURE')).toMatchObject({
			status: 'FAILED',
			errorCode: 'OPERATION_REPLAY_FAILED',
		});
		expect(assess('CANCELLED')).toMatchObject({ status: 'CANCELLED', result: 'CANCELLED' });
		for (const result of ['TIMEOUT', 'UNKNOWN', 'BLOCKED', 'INTERRUPTED'] as const) {
			expect(assess(result)).toMatchObject({
				status: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
			});
		}
	});
});
