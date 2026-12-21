import { describe, expect, it } from 'vitest';
import {
	type OperationResultVerificationInput,
	type ResultEvidence,
	ResultObservationSchema,
	VERIFICATION_METHODS,
	verifyOperationResult,
} from '@/src/operations/operation-result-verification';

const PERMITTED_AT = Date.parse('2026-01-01T00:00:10.000Z');
const AFTER = '2026-01-01T00:00:11.000Z';
const BEFORE = '2026-01-01T00:00:09.000Z';

const evidence = (
	resourceId: string,
	kind: ResultEvidence['kind'],
	options: { trashed?: boolean; observedAt?: string } = {},
): ResultEvidence =>
	kind === 'TRASHED_STATE'
		? {
				resourceId,
				kind,
				trashed: options.trashed ?? true,
				observedAt: options.observedAt ?? AFTER,
			}
		: { resourceId, kind, observedAt: options.observedAt ?? AFTER };

const verify = (
	items: ResultEvidence[],
	overrides: Partial<OperationResultVerificationInput> = {},
) =>
	verifyOperationResult({
		operation: 'TRASH',
		accountId: 'account-1',
		expectedResourceIds: ['a', 'b'],
		permittedAtMs: PERMITTED_AT,
		observation: { status: 'OBSERVED', accountId: 'account-1', evidence: items },
		...overrides,
	});

const UNKNOWN = {
	status: 'UNKNOWN',
	result: 'UNKNOWN',
	errorCode: 'OPERATION_RESULT_UNKNOWN',
} as const;

describe('verifyOperationResult', () => {
	describe('ゴミ箱への移動（TRASH）', () => {
		it('全対象の trashed 情報で完了を確認し、確認方法を返す', () => {
			expect(verify([evidence('a', 'TRASHED_STATE'), evidence('b', 'TRASHED_STATE')])).toEqual({
				status: 'COMPLETED',
				result: 'SUCCESS',
				errorCode: null,
				verificationMethod: 'TRASHED_STATE',
				message: '操作の完了を確認しました',
				confirmedResourceIds: ['a', 'b'],
				insufficientResourceIds: [],
				contradictedResourceIds: [],
				evidenceKinds: ['TRASHED_STATE'],
			});
		});

		it('ゴミ箱での表示でも確認でき、使った証拠の種類を確認方法にまとめる', () => {
			expect(
				verify([evidence('a', 'SHOWN_IN_TRASH'), evidence('b', 'TRASHED_STATE')]),
			).toMatchObject({
				status: 'COMPLETED',
				verificationMethod: 'SHOWN_IN_TRASH+TRASHED_STATE',
			});
		});

		it('一覧からの消失だけでは確定しない', () => {
			expect(
				verify([evidence('a', 'REMOVED_FROM_LIST'), evidence('b', 'REMOVED_FROM_LIST')]),
			).toMatchObject({
				...UNKNOWN,
				verificationMethod: 'REMOVED_FROM_LIST',
				insufficientResourceIds: ['a', 'b'],
			});
		});

		it('一部の対象にしか証拠がない場合は UNKNOWN にする', () => {
			expect(verify([evidence('a', 'TRASHED_STATE')])).toMatchObject({
				...UNKNOWN,
				confirmedResourceIds: ['a'],
				insufficientResourceIds: ['b'],
			});
		});

		it('trashed=false や一覧に残っている観測は完了と矛盾するため UNKNOWN にする（FAILED と断定しない）', () => {
			expect(
				verify([
					evidence('a', 'TRASHED_STATE'),
					evidence('b', 'TRASHED_STATE', { trashed: false }),
				]),
			).toMatchObject({ ...UNKNOWN, contradictedResourceIds: ['b'], confirmedResourceIds: ['a'] });
			expect(
				verify([
					evidence('a', 'TRASHED_STATE'),
					evidence('b', 'SHOWN_IN_TRASH'),
					evidence('b', 'STILL_LISTED'),
				]),
			).toMatchObject({ ...UNKNOWN, contradictedResourceIds: ['b'] });
		});

		it('許可前の観測と対象外のリソースの証拠は使わない', () => {
			expect(
				verify([
					evidence('a', 'TRASHED_STATE', { observedAt: BEFORE }),
					evidence('b', 'TRASHED_STATE'),
					evidence('c', 'TRASHED_STATE'),
				]),
			).toMatchObject({ ...UNKNOWN, confirmedResourceIds: ['b'], insufficientResourceIds: ['a'] });
		});
	});

	describe('完全削除（PERMANENT_DELETE）', () => {
		const permanent = (items: ResultEvidence[]) =>
			verify(items, { operation: 'PERMANENT_DELETE', expectedResourceIds: ['a'] });

		it('404 応答だけでは削除成功と確定しない', () => {
			expect(permanent([evidence('a', 'NOT_FOUND')])).toMatchObject({
				...UNKNOWN,
				verificationMethod: 'NOT_FOUND',
				insufficientResourceIds: ['a'],
			});
		});

		it('一覧からの消失と 404 の両方がそろった場合だけ確定する', () => {
			expect(
				permanent([evidence('a', 'NOT_FOUND'), evidence('a', 'REMOVED_FROM_LIST')]),
			).toMatchObject({
				status: 'COMPLETED',
				verificationMethod: 'NOT_FOUND+REMOVED_FROM_LIST',
			});
		});

		it('ゴミ箱に残っている観測は矛盾として UNKNOWN にする', () => {
			expect(
				permanent([
					evidence('a', 'NOT_FOUND'),
					evidence('a', 'REMOVED_FROM_LIST'),
					evidence('a', 'SHOWN_IN_TRASH'),
				]),
			).toMatchObject({ ...UNKNOWN, contradictedResourceIds: ['a'] });
		});
	});

	describe('十分な証拠がない場合（AC-048）', () => {
		it('観測できない場合は UNKNOWN にする', () => {
			expect(
				verify([], { observation: { status: 'UNAVAILABLE', reason: 'NOT_IMPLEMENTED' } }),
			).toMatchObject({
				...UNKNOWN,
				verificationMethod: VERIFICATION_METHODS.unavailable,
				insufficientResourceIds: ['a', 'b'],
			});
		});

		it('証拠が1つもない場合は UNKNOWN にする', () => {
			expect(verify([])).toMatchObject({
				...UNKNOWN,
				verificationMethod: VERIFICATION_METHODS.noEvidence,
			});
		});

		it('操作と異なるアカウントの観測、またはアカウント未特定の操作では UNKNOWN にする', () => {
			const items = [evidence('a', 'TRASHED_STATE'), evidence('b', 'TRASHED_STATE')];
			expect(
				verify([], {
					observation: { status: 'OBSERVED', accountId: 'account-2', evidence: items },
				}),
			).toMatchObject({ ...UNKNOWN, verificationMethod: VERIFICATION_METHODS.invalid });
			expect(verify(items, { accountId: null })).toMatchObject(UNKNOWN);
		});

		it('確認規則のない操作は証拠があっても UNKNOWN にする', () => {
			for (const operation of ['EMPTY_TRASH', 'DELETE_SHARED_DRIVE', 'MOVE'] as const) {
				expect(
					verify([evidence('a', 'TRASHED_STATE'), evidence('b', 'TRASHED_STATE')], { operation }),
				).toMatchObject({ ...UNKNOWN, verificationMethod: 'TRASHED_STATE' });
			}
			expect(verify([], { operation: 'EMPTY_TRASH' })).toMatchObject({
				...UNKNOWN,
				verificationMethod: VERIFICATION_METHODS.noEvidence,
			});
		});

		it('対象が空の操作は完了にしない', () => {
			expect(verify([evidence('a', 'TRASHED_STATE')], { expectedResourceIds: [] })).toMatchObject(
				UNKNOWN,
			);
		});
	});
});

describe('ResultObservationSchema', () => {
	it('形式に合わない観測を拒否する', () => {
		expect(
			ResultObservationSchema.safeParse({
				status: 'OBSERVED',
				accountId: 'account-1',
				evidence: [{ resourceId: 'a', kind: 'TRASHED_STATE', observedAt: AFTER }],
			}).success,
		).toBe(false);
		expect(
			ResultObservationSchema.safeParse({
				status: 'OBSERVED',
				accountId: 'account-1',
				evidence: [{ resourceId: 'a', kind: 'NOT_FOUND', observedAt: AFTER, extra: 1 }],
			}).success,
		).toBe(false);
		expect(ResultObservationSchema.safeParse({ status: 'COMPLETED' }).success).toBe(false);
	});
});
