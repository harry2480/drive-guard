import {
	createFailureResponse,
	FailureResponseSchema,
	isMessageType,
	MESSAGE_CONTRACTS,
	MESSAGE_TYPES,
	REQUEST_SCHEMAS,
	SUCCESS_RESPONSE_SCHEMAS,
} from '@/src/messaging/message-contract';
import { describe, expect, it } from 'vitest';
import {
	accountIdentifyMessage,
	evaluateMessage,
	OPERATION_ID,
	resultMessage,
	TRACE,
	uuid,
} from './fixtures';

describe('message-contract', () => {
	it('すべてのメッセージ種別に要求・成功応答のスキーマがある', () => {
		expect(MESSAGE_TYPES).toEqual([
			'ACCOUNT_IDENTIFY',
			'OPERATION_EVALUATE',
			'OPERATION_EXECUTE',
			'OPERATION_RESULT',
			'ERROR_REPORT',
		]);
		for (const type of MESSAGE_TYPES) {
			expect(REQUEST_SCHEMAS[type].shape.type.value).toBe(type);
			expect(REQUEST_SCHEMAS[type].shape.payload).toBe(MESSAGE_CONTRACTS[type].request);
			expect(SUCCESS_RESPONSE_SCHEMAS[type].shape.type.value).toBe(type);
			expect(SUCCESS_RESPONSE_SCHEMAS[type].shape.payload).toBe(MESSAGE_CONTRACTS[type].response);
		}
	});

	it('isMessageType は定義済みの種別だけを受け付ける', () => {
		expect(isMessageType('OPERATION_EVALUATE')).toBe(true);
		expect(isMessageType('toString')).toBe(false);
		expect(isMessageType('AUTH_SUCCEEDED')).toBe(false);
		expect(isMessageType(1)).toBe(false);
	});

	describe('ACCOUNT_IDENTIFY', () => {
		it('画面から取得したアカウント識別情報の要求を受け付ける', () => {
			expect(REQUEST_SCHEMAS.ACCOUNT_IDENTIFY.safeParse(accountIdentifyMessage()).success).toBe(
				true,
			);
			const unresolved = {
				...accountIdentifyMessage(),
				payload: { email: null, displayName: null, accountIndex: null },
			};
			expect(REQUEST_SCHEMAS.ACCOUNT_IDENTIFY.safeParse(unresolved).success).toBe(true);
		});

		it('payload に自己申告のタブ ID・アカウント ID を含む要求を拒否する', () => {
			const message = accountIdentifyMessage();
			for (const extra of [{ tabId: 1 }, { accountId: uuid(9) }]) {
				const payload = { ...message.payload, ...extra };
				expect(REQUEST_SCHEMAS.ACCOUNT_IDENTIFY.safeParse({ ...message, payload }).success).toBe(
					false,
				);
			}
		});

		it('応答のアカウント ID は UUID か null に限る', () => {
			const response = (accountId: unknown) => ({
				ok: true,
				type: 'ACCOUNT_IDENTIFY',
				operationId: OPERATION_ID,
				trace: TRACE,
				payload: { accountId },
			});
			expect(SUCCESS_RESPONSE_SCHEMAS.ACCOUNT_IDENTIFY.safeParse(response(uuid(5))).success).toBe(
				true,
			);
			expect(SUCCESS_RESPONSE_SCHEMAS.ACCOUNT_IDENTIFY.safeParse(response(null)).success).toBe(
				true,
			);
			expect(
				SUCCESS_RESPONSE_SCHEMAS.ACCOUNT_IDENTIFY.safeParse(response('user@example.com')).success,
			).toBe(false);
		});
	});

	describe('要求', () => {
		it('正しい要求を受け付ける', () => {
			expect(REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse(evaluateMessage()).success).toBe(true);
			expect(REQUEST_SCHEMAS.OPERATION_RESULT.safeParse(resultMessage()).success).toBe(true);
		});

		it('封筒に未知のキー（自己申告のタブ・ドキュメント等）を含む要求を拒否する', () => {
			const message = { ...evaluateMessage(), tabId: 1, documentId: 'spoofed' };
			expect(REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse(message).success).toBe(false);
		});

		it('payload に未知のキー（自己申告の認証結果等）を含む要求を拒否する', () => {
			const message = evaluateMessage();
			const payload = { ...message.payload, authenticated: true };
			expect(REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse({ ...message, payload }).success).toBe(
				false,
			);
		});

		it('操作識別子・Trace ID が UUID でない要求を拒否する', () => {
			expect(
				REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse({ ...evaluateMessage(), operationId: 'op-1' })
					.success,
			).toBe(false);
			expect(
				REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse({
					...evaluateMessage(),
					trace: { ...TRACE, traceId: 'trace-1' },
				}).success,
			).toBe(false);
		});

		it('操作対象が空の保護判定要求を拒否する', () => {
			const message = evaluateMessage();
			const payload = { ...message.payload, targets: [] };
			expect(REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse({ ...message, payload }).success).toBe(
				false,
			);
		});

		it('実行結果の報告に STARTED を指定できない', () => {
			const message = resultMessage();
			const payload = { ...message.payload, result: 'STARTED' };
			expect(REQUEST_SCHEMAS.OPERATION_RESULT.safeParse({ ...message, payload }).success).toBe(
				false,
			);
		});

		it('channel・version が異なる要求を拒否する', () => {
			expect(
				REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse({ ...evaluateMessage(), channel: 'other' })
					.success,
			).toBe(false);
			expect(
				REQUEST_SCHEMAS.OPERATION_EVALUATE.safeParse({ ...evaluateMessage(), version: 2 }).success,
			).toBe(false);
		});
	});

	describe('応答', () => {
		it('保護状態を確定できない（UNKNOWN）操作に ALLOW を返す応答を拒否する（Fail Closed）', () => {
			const { response } = MESSAGE_CONTRACTS.OPERATION_EVALUATE;
			expect(response.safeParse({ status: 'UNKNOWN', decision: 'DENY' }).success).toBe(true);
			expect(response.safeParse({ status: 'UNKNOWN', decision: 'ALLOW' }).success).toBe(false);
			expect(response.safeParse({ status: 'DIRECT', decision: 'REQUIRE_AUTH' }).success).toBe(true);
		});

		it('所属フォルダを読み取れない画面からの削除は UNKNOWN のまま認証要求を返せる（要件 10.4）', () => {
			const { response } = MESSAGE_CONTRACTS.OPERATION_EVALUATE;
			expect(response.safeParse({ status: 'UNKNOWN', decision: 'REQUIRE_AUTH' }).success).toBe(
				true,
			);
		});

		it('成功応答は操作識別子と Trace を含む', () => {
			const parsed = SUCCESS_RESPONSE_SCHEMAS.OPERATION_RESULT.safeParse({
				ok: true,
				type: 'OPERATION_RESULT',
				operationId: OPERATION_ID,
				trace: TRACE,
				payload: { recorded: true },
			});
			expect(parsed.success).toBe(true);
			expect(
				SUCCESS_RESPONSE_SCHEMAS.OPERATION_RESULT.safeParse({
					ok: true,
					type: 'OPERATION_RESULT',
					payload: { recorded: true },
				}).success,
			).toBe(false);
		});

		it('createFailureResponse は失敗応答スキーマに合う値を返す', () => {
			const response = createFailureResponse(
				{ operationId: OPERATION_ID, trace: TRACE },
				'HANDLER_FAILED',
				'STORAGE_READ_FAILED',
			);
			expect(FailureResponseSchema.parse(response)).toEqual({
				ok: false,
				operationId: OPERATION_ID,
				trace: TRACE,
				error: { reason: 'HANDLER_FAILED', errorCode: 'STORAGE_READ_FAILED' },
			});
		});

		it('失敗応答の errorCode は標準エラーコードに限る', () => {
			const response = createFailureResponse({ operationId: null, trace: null }, 'UNKNOWN_TYPE');
			expect(
				FailureResponseSchema.safeParse({
					...response,
					error: { reason: 'UNKNOWN_TYPE', errorCode: 'NOT_A_CODE' },
				}).success,
			).toBe(false);
		});
	});
});
