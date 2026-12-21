import {
	extractCorrelation,
	MAX_ISSUE_PATHS,
	parseRequestMessage,
} from '@/src/messaging/parse-message';
import { describe, expect, it } from 'vitest';
import { evaluateMessage, OPERATION_ID, resultMessage, TRACE } from './fixtures';

describe('parseRequestMessage', () => {
	it('正しいメッセージを種別ごとのスキーマで検証して返す', () => {
		expect(parseRequestMessage(evaluateMessage())).toEqual({
			ok: true,
			message: evaluateMessage(),
		});
		expect(parseRequestMessage(resultMessage())).toEqual({ ok: true, message: resultMessage() });
	});

	it.each([null, 'message', 1, [], {}])(
		'オブジェクトでない・空のメッセージ（%s）は INVALID_ENVELOPE',
		(raw) => {
			const result = parseRequestMessage(raw);
			expect(result).toMatchObject({ ok: false, reason: 'INVALID_ENVELOPE', type: null });
		},
	);

	it('封筒の不正箇所のパスだけを返す（値は返さない）', () => {
		const result = parseRequestMessage({
			...evaluateMessage(),
			operationId: 'secret-like-value',
		});
		expect(result).toEqual({
			ok: false,
			reason: 'INVALID_ENVELOPE',
			type: null,
			issuePaths: ['operationId'],
		});
	});

	it('封筒に未知のキーがある場合は INVALID_ENVELOPE', () => {
		const result = parseRequestMessage({ ...evaluateMessage(), tabId: 99 });
		expect(result).toMatchObject({ ok: false, reason: 'INVALID_ENVELOPE' });
	});

	it('未知のメッセージ種別は UNKNOWN_TYPE', () => {
		expect(parseRequestMessage({ ...evaluateMessage(), type: 'AUTH_SUCCEEDED' })).toEqual({
			ok: false,
			reason: 'UNKNOWN_TYPE',
			type: null,
			issuePaths: ['type'],
		});
		expect(parseRequestMessage({ ...evaluateMessage(), type: '__proto__' })).toMatchObject({
			reason: 'UNKNOWN_TYPE',
		});
	});

	it('種別に合わない payload は INVALID_PAYLOAD とし、種別と不正箇所を返す', () => {
		const message = evaluateMessage();
		const result = parseRequestMessage({
			...message,
			payload: { ...message.payload, operation: 'FORMAT_DISK' },
		});
		expect(result).toEqual({
			ok: false,
			reason: 'INVALID_PAYLOAD',
			type: 'OPERATION_EVALUATE',
			issuePaths: ['payload.operation'],
		});
	});

	it('他の種別の payload を付けたメッセージは INVALID_PAYLOAD', () => {
		const result = parseRequestMessage({ ...evaluateMessage(), payload: resultMessage().payload });
		expect(result).toMatchObject({ ok: false, reason: 'INVALID_PAYLOAD' });
	});

	it('記録する不正箇所の件数に上限を設ける', () => {
		const message = evaluateMessage();
		const targets = Array.from({ length: MAX_ISSUE_PATHS + 5 }, () => ({ resourceId: '' }));
		const result = parseRequestMessage({ ...message, payload: { ...message.payload, targets } });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.issuePaths).toHaveLength(MAX_ISSUE_PATHS);
		}
	});
});

describe('extractCorrelation', () => {
	it('形式が正しい operationId・trace を取り出す', () => {
		expect(extractCorrelation({ operationId: OPERATION_ID, trace: TRACE, type: 'X' })).toEqual({
			operationId: OPERATION_ID,
			trace: TRACE,
		});
	});

	it('形式が不正な値は null にする', () => {
		expect(extractCorrelation({ operationId: 'op-1', trace: { traceId: 'x' } })).toEqual({
			operationId: null,
			trace: null,
		});
		expect(extractCorrelation('message')).toEqual({ operationId: null, trace: null });
		expect(extractCorrelation(null)).toEqual({ operationId: null, trace: null });
	});
});
