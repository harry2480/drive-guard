import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/src/errors/app-error';
import { VERIFICATION_METHODS } from '@/src/operations/operation-result-verification';
import {
	createOperationResultVerifier,
	createUnavailableResultObserver,
	type OperationResultObserver,
	RESULT_OBSERVATION_TIMEOUT_MS,
	type ResultVerificationRequest,
} from '@/src/operations/operation-result-verifier';

const PERMITTED_AT = Date.parse('2026-01-01T00:00:10.000Z');

const REQUEST: ResultVerificationRequest = {
	operationId: '00000000-0000-4000-8000-000000000101',
	operation: 'TRASH',
	accountId: 'account-1',
	resourceIds: ['a'],
	tabId: 7,
	documentId: 'DOCUMENT-1',
	permittedAtMs: PERMITTED_AT,
	trace: {
		traceId: '00000000-0000-4000-8000-000000000201',
		spanId: '00000000-0000-4000-8000-000000000202',
		parentSpanId: null,
	},
};

const trashedObservation = {
	status: 'OBSERVED',
	accountId: 'account-1',
	evidence: [
		{ resourceId: 'a', kind: 'TRASHED_STATE', trashed: true, observedAt: '2026-01-01T00:00:11Z' },
	],
};

const UNKNOWN = {
	status: 'UNKNOWN',
	result: 'UNKNOWN',
	errorCode: 'OPERATION_RESULT_UNKNOWN',
} as const;

afterEach(() => {
	vi.useRealTimers();
});

describe('createOperationResultVerifier', () => {
	it('確認手段の観測で完了を確認し、許可時刻は確認手段に渡さない', async () => {
		const observe = vi.fn(async () => trashedObservation);
		const verifier = createOperationResultVerifier({ observer: { observe } });

		const outcome = await verifier.verify(REQUEST);

		expect(outcome).toMatchObject({
			verification: { status: 'COMPLETED', verificationMethod: 'TRASHED_STATE' },
			error: null,
		});
		expect(observe).toHaveBeenCalledWith(
			expect.not.objectContaining({ permittedAtMs: expect.anything() }),
		);
		expect(observe).toHaveBeenCalledWith(
			expect.objectContaining({ operationId: REQUEST.operationId, resourceIds: ['a'] }),
		);
	});

	it('確認手段が失敗した場合は原因を返し、UNKNOWN にする', async () => {
		const failure = new AppError('OPERATION_RESULT_UNKNOWN', 'adapter failed');
		const verifier = createOperationResultVerifier({
			observer: {
				observe: async () => {
					throw failure;
				},
			},
		});

		await expect(verifier.verify(REQUEST)).resolves.toEqual({
			verification: expect.objectContaining({
				...UNKNOWN,
				verificationMethod: VERIFICATION_METHODS.error,
			}),
			error: failure,
		});
	});

	it('確認手段が時間内に応答しない場合は UNKNOWN にする', async () => {
		vi.useFakeTimers();
		const observer: OperationResultObserver = { observe: () => new Promise(() => undefined) };
		const verifier = createOperationResultVerifier({ observer });

		const pending = verifier.verify(REQUEST);
		await vi.advanceTimersByTimeAsync(RESULT_OBSERVATION_TIMEOUT_MS);

		const outcome = await pending;
		expect(outcome.verification).toMatchObject({
			...UNKNOWN,
			verificationMethod: VERIFICATION_METHODS.timeout,
		});
		expect(outcome.error).toBeInstanceOf(AppError);
	});

	it('形式に合わない応答は使わず UNKNOWN にする', async () => {
		const verifier = createOperationResultVerifier({
			observer: { observe: async () => ({ status: 'OBSERVED', evidence: 'trashed' }) },
		});

		const outcome = await verifier.verify(REQUEST);
		expect(outcome.verification).toMatchObject({
			...UNKNOWN,
			verificationMethod: VERIFICATION_METHODS.invalid,
		});
		expect(outcome.error).not.toBeNull();
	});
});

describe('createUnavailableResultObserver', () => {
	it('常に観測不能を返し、結果は UNKNOWN になる', async () => {
		const verifier = createOperationResultVerifier({
			observer: createUnavailableResultObserver('DRIVE_ADAPTER_NOT_AVAILABLE'),
		});

		await expect(verifier.verify(REQUEST)).resolves.toEqual({
			verification: expect.objectContaining({
				...UNKNOWN,
				verificationMethod: VERIFICATION_METHODS.unavailable,
			}),
			error: null,
		});
	});
});
