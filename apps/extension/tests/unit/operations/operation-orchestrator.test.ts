import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountResolution } from '@/src/accounts/account-manager';
import type { RateLimitedPasswordVerifyResult } from '@/src/auth/rate-limited-password-verifier';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import { AppError } from '@/src/errors/app-error';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { LogPersistenceHealth } from '@/src/logging/resilient-log-sink';
import type { TraceContext } from '@/src/logging/trace-context';
import type { RequestPayload } from '@/src/messaging/message-contract';
import { createHierarchyResolutionService } from '@/src/operations/hierarchy-resolution-service';
import {
	createOperationOrchestrator,
	OPERATION_FLOW_EVENTS,
	type OperationSender,
} from '@/src/operations/operation-orchestrator';
import {
	isTerminalOperationStatus,
	type OperationRecordManager,
} from '@/src/operations/operation-record-manager';
import {
	createOperationResultVerifier,
	type ResultObservationRequest,
} from '@/src/operations/operation-result-verifier';
import type { OperationStatus } from '@/src/schemas/enums';
import type { OperationRecord } from '@/src/schemas/operation-record';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { protectedResource } from '../helpers/storage-test-setup';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const OPERATION_ID = uuid(101);
const TRACE: TraceContext = { traceId: uuid(201), spanId: uuid(202), parentSpanId: null };
const SENDER: OperationSender = { tabId: 7, documentId: 'DOCUMENT-1' };
const ACCOUNT_ID = 'account-1';

/** フォルダ folder-1（再帰保護）の中にあるファイルを選択した操作 */
const payload = (
	overrides: Partial<RequestPayload<'OPERATION_EVALUATE'>> = {},
): RequestPayload<'OPERATION_EVALUATE'> => ({
	operation: 'TRASH',
	accountId: ACCOUNT_ID,
	targets: [{ resourceId: 'resource-1', resourceType: 'file', name: '報告書' }],
	screen: {
		viewType: 'FOLDER',
		currentFolderId: 'folder-1',
		breadcrumbIds: ['root'],
		breadcrumbComplete: true,
	},
	...overrides,
});

/** 所属フォルダを読み取れない画面（検索結果）の画面情報 */
const SEARCH_SCREEN: RequestPayload<'OPERATION_EVALUATE'>['screen'] = {
	viewType: 'SEARCH',
	currentFolderId: null,
	breadcrumbIds: [],
	breadcrumbComplete: false,
};

const identified = (id = ACCOUNT_ID): AccountResolution => ({
	status: 'identified',
	account: {
		id,
		email: 'user@example.com',
		displayName: null,
		firstSeenAt: '2026-01-01T00:00:00.000Z',
		lastVerifiedAt: '2026-01-01T00:00:00.000Z',
		identificationStatus: 'identified',
	},
});

/** 状態の履歴を残すインメモリの操作記録。終了済みの記録は更新できない */
const createFakeRecords = () => {
	const history = new Map<string, OperationStatus[]>();
	const completed = new Map<string, { status: OperationStatus; result: string }>();
	let count = 0;
	const update = (id: string, status: OperationStatus) => {
		const list = history.get(id);
		if (list === undefined || isTerminalOperationStatus(list.at(-1)!)) {
			throw new AppError('OPERATION_RESULT_UNKNOWN', 'not active');
		}
		list.push(status);
	};
	const records: Pick<OperationRecordManager, 'start' | 'updateStatus' | 'complete'> = {
		start: async (input) => {
			const id = uuid(9000 + ++count);
			history.set(id, [input.status ?? 'DETECTED']);
			return {
				id,
				traceId: input.trace.traceId,
				accountId: input.accountId,
				operation: input.operation,
				resourceIds: [...input.resourceIds],
				status: input.status ?? 'DETECTED',
				startedAt: '2026-01-01T00:00:00.000Z',
				completedAt: null,
				lastUpdatedAt: '2026-01-01T00:00:00.000Z',
				result: 'STARTED',
			} satisfies OperationRecord;
		},
		updateStatus: async (id, status) => {
			update(id, status);
			return {} as OperationRecord;
		},
		complete: async (id, input) => {
			update(id, input.status);
			completed.set(id, input);
			return {} as OperationRecord;
		},
	};
	const only = () => {
		const [entry] = [...history.values()];
		return entry ?? [];
	};
	const onlyResult = () => [...completed.values()][0];
	return { records, history, only, onlyResult };
};

type SetupOptions = {
	rules?: ProtectedResource[];
	listRules?: () => Promise<ProtectedResource[]>;
	evaluationTimeoutMs?: number;
	verify?: () => Promise<RateLimitedPasswordVerifyResult>;
	/** 実行結果の確認手段。省略時は対象が trashed になったことを観測する */
	observe?: (request: ResultObservationRequest, observedAt: string) => Promise<unknown>;
};

const setup = (options: SetupOptions = {}) => {
	const rules = options.rules ?? [protectedResource()];
	let time = T0;
	let idCount = 0;
	const generateId = () => uuid(1000 + ++idCount);
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'operations',
		sink,
		extensionVersion: '0.0.0',
		now: () => time,
		generateId,
	});
	const fake = createFakeRecords();
	const accounts = new Map<number, AccountResolution>([[SENDER.tabId, identified()]]);
	const state = { revision: 3, health: 'HEALTHY' as LogPersistenceHealth };
	const repository = {
		listByAccount: vi.fn(options.listRules ?? (async () => rules)),
		register: vi.fn(),
	};
	const authorizationManager = createAuthorizationManager({ logger, now: () => time, generateId });
	const verify = vi.fn(
		options.verify ??
			(async (): Promise<RateLimitedPasswordVerifyResult> => ({
				status: 'SUCCESS',
				credentialId: uuid(5),
			})),
	);
	const openAuthPage = vi.fn(async () => undefined);
	const loadProtectionRevision = vi.fn(async () => state.revision);
	const onError = vi.fn();
	const observe = vi.fn(
		(request: ResultObservationRequest) =>
			options.observe?.(request, new Date(time).toISOString()) ??
			Promise.resolve({
				status: 'OBSERVED',
				accountId: ACCOUNT_ID,
				evidence: request.resourceIds.map((resourceId) => ({
					resourceId,
					kind: 'TRASHED_STATE',
					trashed: true,
					observedAt: new Date(time).toISOString(),
				})),
			}),
	);
	const orchestrator = createOperationOrchestrator({
		records: fake.records,
		accountManager: {
			getCurrentAccount: (tabId) =>
				accounts.get(tabId) ?? {
					status: 'unresolved',
					errorCode: 'ACCOUNT_UNRESOLVED',
					reason: 'NOT_OBSERVED',
				},
		},
		hierarchy: createHierarchyResolutionService({
			repository,
			logger,
			now: () => time,
			timeoutMs: options.evaluationTimeoutMs ?? 10_000,
		}),
		loadRules: async () => rules,
		loadProtectionRevision,
		authorizationManager,
		passwordVerifier: { verify },
		openAuthPage,
		resultVerifier: createOperationResultVerifier({ observer: { observe }, timeoutMs: 5_000 }),
		getLogHealth: () => state.health,
		logger,
		now: () => time,
		generateId,
		onError,
		authTimeoutMs: 60_000,
		resultTimeoutMs: 30_000,
		grantTtlMs: 30_000,
	});
	const advance = (ms: number) => {
		time += ms;
	};
	const evaluate = (overrides: Partial<RequestPayload<'OPERATION_EVALUATE'>> = {}) =>
		orchestrator.evaluate({
			operationId: OPERATION_ID,
			trace: TRACE,
			sender: SENDER,
			payload: payload(overrides),
		});
	const requestId = () => {
		const call = openAuthPage.mock.calls[0] as unknown as [string] | undefined;
		if (call === undefined) throw new Error('auth page was not opened');
		return call[0];
	};
	const execute = (
		overrides: Partial<RequestPayload<'OPERATION_EXECUTE'>> = {},
		sender: OperationSender = SENDER,
	) =>
		orchestrator.execute({
			operationId: OPERATION_ID,
			trace: TRACE,
			sender,
			payload: payload(overrides),
		});
	const report = (
		result: RequestPayload<'OPERATION_RESULT'>['result'],
		sender: OperationSender = SENDER,
	) =>
		orchestrator.reportResult({
			operationId: OPERATION_ID,
			trace: TRACE,
			sender,
			payload: { result, resourceIds: ['resource-1'] },
		});
	/** 認証画面を開き、パスワードで認証するまで進める */
	const authorize = async () => {
		await evaluate();
		await orchestrator.loadAuthRequest(requestId());
		return orchestrator.submitPassword(requestId(), 'correct horse battery staple');
	};
	const events = (event: string) => sink.entries.filter((entry) => entry.event === event);
	const completedLog = () => {
		const [entry] = events(OPERATION_FLOW_EVENTS.completed);
		if (entry === undefined) throw new Error('no completed log');
		return entry;
	};
	return {
		orchestrator,
		sink,
		fake,
		accounts,
		state,
		repository,
		verify,
		openAuthPage,
		loadProtectionRevision,
		onError,
		observe,
		advance,
		evaluate,
		execute,
		report,
		requestId,
		authorize,
		events,
		completedLog,
	};
};

afterEach(() => {
	vi.useRealTimers();
});

describe('createOperationOrchestrator', () => {
	describe('非保護の操作', () => {
		it('許可された遷移だけで実行まで進め、結果の報告で完了にする（7.3・7.4）', async () => {
			const t = setup({ rules: [] });

			await expect(t.evaluate()).resolves.toEqual({ status: 'UNPROTECTED', decision: 'ALLOW' });
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('EXECUTING');

			await expect(t.report('SUCCESS')).resolves.toEqual({ recorded: true });
			expect(t.fake.only()).toEqual([
				'DETECTED',
				'BLOCKED_PENDING',
				'RESOLVING',
				'EVALUATING',
				'EXECUTING',
				'VERIFYING',
				'COMPLETED',
			]);
			expect(t.fake.onlyResult()).toEqual({ status: 'COMPLETED', result: 'SUCCESS' });
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBeNull();
		});

		it('操作の許可と実際の成功を別のログで記録し、FR-027 の項目を残す', async () => {
			const t = setup({ rules: [] });
			await t.evaluate();

			const [permitted] = t.events(OPERATION_FLOW_EVENTS.permitted);
			expect(permitted).toMatchObject({ result: 'SUCCESS', operationId: OPERATION_ID });
			// 許可しただけでは完了ログを残さない
			expect(t.events(OPERATION_FLOW_EVENTS.completed)).toHaveLength(0);

			t.advance(1500);
			await t.report('FAILURE');
			const completed = t.completedLog();
			expect(completed).toMatchObject({
				result: 'FAILURE',
				errorCode: 'OPERATION_REPLAY_FAILED',
				operation: 'TRASH',
				resourceIds: ['resource-1'],
				accountId: ACCOUNT_ID,
				durationMs: 1500,
			});
			expect(completed.context).toMatchObject({
				finalStatus: 'FAILED',
				detectedAt: '2026-01-01T00:00:00.000Z',
				detectionRoute: 'CONTENT_SCRIPT',
				blockResult: 'BLOCKED_PENDING',
				resourceCount: 1,
				protectedCount: 0,
				protectionDecision: 'ALLOW',
				protectionStatus: 'UNPROTECTED',
				authRequired: false,
				authResult: 'NOT_REQUIRED',
				grantIssueResult: 'NOT_REQUIRED',
				grantConsumeResult: 'NOT_REQUIRED',
				permitted: true,
				executionResult: 'FAILURE',
				verificationMethod: 'CONTENT_SCRIPT_REPORT',
			});
			// 失敗の報告では Drive 上の確認を行わない
			expect(t.observe).not.toHaveBeenCalled();
		});

		it('結果の報告がないまま待ち時間を過ぎたら確認不能（UNKNOWN）にする', async () => {
			vi.useFakeTimers();
			const t = setup({ rules: [] });
			await t.evaluate();

			await vi.advanceTimersByTimeAsync(30_000);
			expect(t.fake.onlyResult()).toEqual({ status: 'UNKNOWN', result: 'UNKNOWN' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'OPERATION_RESULT_UNKNOWN' });
			await expect(t.report('SUCCESS')).resolves.toEqual({ recorded: false });
		});

		it('成功の報告を trashed 情報で確認してから完了にし、確認方法を記録する（7.5）', async () => {
			const t = setup({ rules: [] });
			await t.evaluate();
			await t.report('SUCCESS');

			expect(t.observe).toHaveBeenCalledWith(
				expect.objectContaining({
					operationId: OPERATION_ID,
					operation: 'TRASH',
					accountId: ACCOUNT_ID,
					resourceIds: ['resource-1'],
					tabId: SENDER.tabId,
					documentId: SENDER.documentId,
				}),
			);
			const [verified] = t.events(OPERATION_FLOW_EVENTS.verified);
			expect(verified).toMatchObject({
				result: 'SUCCESS',
				context: {
					verificationMethod: 'CONTENT_SCRIPT_REPORT+TRASHED_STATE',
					confirmedResourceIds: ['resource-1'],
				},
			});
			expect(t.completedLog().context).toMatchObject({
				finalStatus: 'COMPLETED',
				verificationMethod: 'CONTENT_SCRIPT_REPORT+TRASHED_STATE',
			});
		});

		it('確認手段がない場合は成功の報告でも UNKNOWN として記録する（AC-048）', async () => {
			const t = setup({
				rules: [],
				observe: async () => ({ status: 'UNAVAILABLE', reason: 'DRIVE_ADAPTER_NOT_AVAILABLE' }),
			});
			await t.evaluate();
			await expect(t.report('SUCCESS')).resolves.toEqual({ recorded: true });

			expect(t.fake.only().slice(-2)).toEqual(['VERIFYING', 'UNKNOWN']);
			expect(t.fake.onlyResult()).toEqual({ status: 'UNKNOWN', result: 'UNKNOWN' });
			expect(t.completedLog()).toMatchObject({
				level: 'WARN',
				result: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
				context: {
					finalStatus: 'UNKNOWN',
					permitted: true,
					executionResult: 'SUCCESS',
					verificationMethod: 'CONTENT_SCRIPT_REPORT+OBSERVATION_UNAVAILABLE',
				},
			});
		});

		it('許可前の古い観測では完了にしない', async () => {
			const t = setup({
				rules: [],
				observe: async (request) => ({
					status: 'OBSERVED',
					accountId: ACCOUNT_ID,
					evidence: request.resourceIds.map((resourceId) => ({
						resourceId,
						kind: 'TRASHED_STATE',
						trashed: true,
						observedAt: new Date(T0 - 1).toISOString(),
					})),
				}),
			});
			await t.evaluate();
			await t.report('SUCCESS');

			expect(t.fake.onlyResult()).toEqual({ status: 'UNKNOWN', result: 'UNKNOWN' });
		});

		it('確認手段の失敗は記録したうえで UNKNOWN にし、FAILED や成功にしない', async () => {
			const t = setup({
				rules: [],
				observe: async () => {
					throw new AppError('OPERATION_RESULT_UNKNOWN', 'adapter failed');
				},
			});
			await t.evaluate();
			await expect(t.report('SUCCESS')).resolves.toEqual({ recorded: true });

			expect(t.fake.onlyResult()).toEqual({ status: 'UNKNOWN', result: 'UNKNOWN' });
			const [verified] = t.events(OPERATION_FLOW_EVENTS.verified);
			expect(verified).toMatchObject({
				level: 'WARN',
				result: 'UNKNOWN',
				errorCode: 'OPERATION_RESULT_UNKNOWN',
				context: { verificationMethod: 'CONTENT_SCRIPT_REPORT+OBSERVATION_ERROR' },
			});
			expect(verified?.errorMessage).toContain('adapter failed');
		});

		it('別のタブからの結果報告は記録しない', async () => {
			const t = setup({ rules: [] });
			await t.evaluate();

			await expect(t.report('SUCCESS', { tabId: 8, documentId: 'DOCUMENT-1' })).resolves.toEqual({
				recorded: false,
			});
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('EXECUTING');
		});
	});

	describe('保護対象の操作', () => {
		it('認証を要求し、認証成功後に同じ操作だけを1回許可する（AC-019）', async () => {
			const t = setup();

			await expect(t.evaluate()).resolves.toEqual({
				status: 'INHERITED',
				decision: 'REQUIRE_AUTH',
			});
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTH_REQUIRED');
			expect(t.openAuthPage).toHaveBeenCalledTimes(1);

			const view = await t.orchestrator.loadAuthRequest(t.requestId());
			expect(view).toMatchObject({
				requestId: t.requestId(),
				operation: 'TRASH',
				account: { accountId: ACCOUNT_ID, email: 'user@example.com' },
				protectedCount: 1,
				targets: [{ resourceId: 'resource-1', name: '報告書', protected: true }],
			});
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTHENTICATING');

			await expect(
				t.orchestrator.submitPassword(t.requestId(), 'correct horse battery staple'),
			).resolves.toEqual({ status: 'AUTHORIZED' });
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTHORIZED');

			await expect(t.execute()).resolves.toEqual({ permitted: true, errorCode: null });
			// 同じ操作の2回目は許可しない
			await expect(t.execute()).resolves.toEqual({ permitted: false, errorCode: 'GRANT_MISMATCH' });

			await t.report('SUCCESS');
			expect(t.fake.only()).toEqual([
				'DETECTED',
				'BLOCKED_PENDING',
				'RESOLVING',
				'EVALUATING',
				'AUTH_REQUIRED',
				'AUTHENTICATING',
				'AUTHORIZED',
				'EXECUTING',
				'VERIFYING',
				'COMPLETED',
			]);
			expect(t.completedLog().context).toMatchObject({
				authRequired: true,
				authResult: 'SUCCEEDED',
				authMethod: 'password',
				grantIssueResult: 'ISSUED',
				grantConsumeResult: 'CONSUMED',
				permitted: true,
				executionResult: 'SUCCESS',
			});
			expect(t.sink.entries.map((entry) => entry.event)).toEqual(
				expect.arrayContaining(['grant.issued', 'grant.consumed']),
			);
		});

		it('一連の処理のログがすべて同じ Trace ID で追跡できる（AC-055）', async () => {
			const t = setup();
			await t.authorize();
			await t.execute();
			await t.report('SUCCESS');

			expect(t.sink.entries.length).toBeGreaterThan(5);
			for (const entry of t.sink.entries) {
				expect(entry.traceId).toBe(TRACE.traceId);
			}
		});

		it('認証許可と異なる対象・ドキュメントでの再実行は許可しない（FR-014）', async () => {
			const t = setup();
			await t.authorize();

			await expect(
				t.execute({ targets: [{ resourceId: 'resource-2', resourceType: 'file', name: '別' }] }),
			).resolves.toEqual({ permitted: false, errorCode: 'GRANT_MISMATCH' });
			expect(t.fake.onlyResult()).toEqual({ status: 'DENIED', result: 'BLOCKED' });

			const other = setup();
			await other.authorize();
			await expect(
				other.execute({}, { tabId: SENDER.tabId, documentId: 'DOCUMENT-2' }),
			).resolves.toEqual({ permitted: false, errorCode: 'GRANT_MISMATCH' });
		});

		it('認証失敗では操作を許可せず、そのまま閉じたら認証失敗として拒否する（AC-020）', async () => {
			const t = setup({
				verify: async () => ({ status: 'FAILURE', reason: 'MISMATCH' }),
			});

			await expect(t.authorize()).resolves.toEqual({ status: 'FAILED', reason: 'MISMATCH' });
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTHENTICATING');
			await expect(t.execute()).resolves.toEqual({ permitted: false, errorCode: 'GRANT_MISMATCH' });

			await t.orchestrator.cancelAuthentication(t.requestId(), 'WINDOW_CLOSED');
			expect(t.fake.onlyResult()).toEqual({ status: 'DENIED', result: 'BLOCKED' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'AUTH_FAILED' });
			expect(t.events('grant.issued')).toHaveLength(0);
		});

		it('待機時間中は照合せずに待機を返す（FR-016）', async () => {
			const t = setup({
				verify: async () => ({
					status: 'RATE_LIMITED',
					errorCode: 'AUTH_RATE_LIMITED',
					lockedUntil: '2026-01-01T00:00:30.000Z',
					retryAfterMs: 30_000,
				}),
			});
			await expect(t.authorize()).resolves.toEqual({
				status: 'RATE_LIMITED',
				retryAfterMs: 30_000,
			});
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTHENTICATING');
		});

		it('パスワード未登録なら認証器を利用できないとして拒否する', async () => {
			const t = setup({ verify: async () => ({ status: 'FAILURE', reason: 'NOT_REGISTERED' }) });
			await expect(t.authorize()).resolves.toEqual({ status: 'FAILED', reason: 'NOT_REGISTERED' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'AUTHENTICATOR_UNAVAILABLE' });
		});

		it('認証キャンセルでは操作を許可しない（AC-021）', async () => {
			const t = setup();
			await t.evaluate();
			await t.orchestrator.loadAuthRequest(t.requestId());

			await t.orchestrator.cancelAuthentication(t.requestId(), 'USER_CANCELLED');
			expect(t.fake.onlyResult()).toEqual({ status: 'CANCELLED', result: 'CANCELLED' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'AUTH_CANCELLED' });
			await expect(
				t.orchestrator.submitPassword(t.requestId(), 'correct horse battery staple'),
			).resolves.toEqual({ status: 'EXPIRED' });
			await expect(t.execute()).resolves.toEqual({ permitted: false, errorCode: 'GRANT_MISMATCH' });
		});

		it('認証タイムアウトでは操作を拒否する（AC-022）', async () => {
			vi.useFakeTimers();
			const t = setup();
			await t.evaluate();
			await t.orchestrator.loadAuthRequest(t.requestId());

			await vi.advanceTimersByTimeAsync(60_000);
			expect(t.fake.onlyResult()).toEqual({ status: 'DENIED', result: 'TIMEOUT' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'AUTH_TIMEOUT' });
			expect(t.completedLog().context).toMatchObject({ authResult: 'TIMEOUT' });
			await expect(t.orchestrator.loadAuthRequest(t.requestId())).resolves.toBeNull();
		});

		it('認証後に再実行されないまま許可の期限が切れたら EXPIRED にする', async () => {
			vi.useFakeTimers();
			const t = setup();
			await t.authorize();

			await vi.advanceTimersByTimeAsync(30_000);
			expect(t.fake.onlyResult()).toEqual({ status: 'EXPIRED', result: 'TIMEOUT' });
			await expect(t.execute()).resolves.toEqual({ permitted: false, errorCode: 'GRANT_MISMATCH' });
		});

		it('認証済みの操作では、画面を閉じてもキャンセルしない', async () => {
			const t = setup();
			await t.authorize();
			await t.orchestrator.cancelAuthentication(t.requestId(), 'WINDOW_CLOSED');
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTHORIZED');
		});

		describe('認証後の再検証（FR-014）', () => {
			it('保護設定が変わっていたら許可を発行しない', async () => {
				const t = setup();
				await t.evaluate();
				await t.orchestrator.loadAuthRequest(t.requestId());
				t.state.revision = 4;

				await expect(
					t.orchestrator.submitPassword(t.requestId(), 'correct horse battery staple'),
				).resolves.toEqual({ status: 'EXPIRED' });
				expect(t.completedLog()).toMatchObject({ errorCode: 'CONFIG_CHANGED' });
				expect(t.events('grant.issued')).toHaveLength(0);
			});

			it('操作中のアカウントが変わっていたら許可を発行しない', async () => {
				const t = setup();
				await t.evaluate();
				await t.orchestrator.loadAuthRequest(t.requestId());
				t.accounts.set(SENDER.tabId, identified('account-2'));

				await t.orchestrator.submitPassword(t.requestId(), 'correct horse battery staple');
				expect(t.completedLog()).toMatchObject({ errorCode: 'ACCOUNT_MISMATCH' });
			});

			it('保護状態が変わっていたら許可を発行しない', async () => {
				const rules = [protectedResource()];
				const t = setup({ listRules: async () => rules });
				await t.evaluate();
				await t.orchestrator.loadAuthRequest(t.requestId());
				rules.splice(0);

				await t.orchestrator.submitPassword(t.requestId(), 'correct horse battery staple');
				expect(t.completedLog()).toMatchObject({ errorCode: 'TARGET_CHANGED' });
			});
		});

		it('ログを永続化できない間は保護対象の削除を許可しない（FR-044）', async () => {
			const t = setup();
			t.state.health = 'ERROR';
			await expect(t.evaluate()).resolves.toEqual({ status: 'INHERITED', decision: 'DENY' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'LOG_PERSIST_FAILED' });
			expect(t.openAuthPage).not.toHaveBeenCalled();
		});

		it('非保護ならログの異常時も警告付きで許可する（FR-044）', async () => {
			const t = setup({ rules: [] });
			t.state.health = 'DEGRADED';
			await expect(t.evaluate()).resolves.toEqual({ status: 'UNPROTECTED', decision: 'ALLOW' });
		});
	});

	describe('所属フォルダを読み取れない画面からの削除（要件 10.4、AC-039）', () => {
		it('継承しうる保護があれば UNKNOWN のまま認証を要求し、理由を画面とログに示す', async () => {
			const t = setup();

			await expect(t.evaluate({ screen: SEARCH_SCREEN })).resolves.toEqual({
				status: 'UNKNOWN',
				decision: 'REQUIRE_AUTH',
			});
			expect(t.openAuthPage).toHaveBeenCalledTimes(1);
			const [decided] = t.events(OPERATION_FLOW_EVENTS.decided);
			expect(decided?.context).toMatchObject({
				decision: 'REQUIRE_AUTH',
				protectionStatus: 'UNKNOWN',
				reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
			});

			const view = await t.orchestrator.loadAuthRequest(t.requestId());
			expect(view).toMatchObject({
				protectedCount: 0,
				possiblyProtectedCount: 1,
				targets: [{ resourceId: 'resource-1', protected: false, possiblyProtected: true }],
				rules: [],
			});

			// 認証後の再検証でも同じ判定になり、1回だけ許可する
			await expect(
				t.orchestrator.submitPassword(t.requestId(), 'correct horse battery staple'),
			).resolves.toEqual({ status: 'AUTHORIZED' });
			await expect(t.execute({ screen: SEARCH_SCREEN })).resolves.toEqual({
				permitted: true,
				errorCode: null,
			});
		});

		it('継承しうる保護（再帰保護）がなければ通常どおり非保護として許可する', async () => {
			const t = setup({ rules: [protectedResource({ protectionMode: 'self' })] });
			await expect(t.evaluate({ screen: SEARCH_SCREEN })).resolves.toEqual({
				status: 'UNPROTECTED',
				decision: 'ALLOW',
			});
			expect(t.openAuthPage).not.toHaveBeenCalled();
		});

		it('対象そのものが保護対象なら直接保護として認証を要求する', async () => {
			const t = setup({
				rules: [
					protectedResource(),
					protectedResource({
						id: uuid(1002),
						resourceId: 'resource-1',
						resourceType: 'file',
						protectionMode: 'self',
					}),
				],
			});
			await expect(t.evaluate({ screen: SEARCH_SCREEN })).resolves.toEqual({
				status: 'DIRECT',
				decision: 'REQUIRE_AUTH',
			});
		});

		it('フォルダ画面での判定は変わらない（継承保護として認証を要求する）', async () => {
			const t = setup();
			await expect(t.evaluate()).resolves.toEqual({
				status: 'INHERITED',
				decision: 'REQUIRE_AUTH',
			});
		});
	});

	describe('判定不能・タイムアウト・例外（Fail Closed）', () => {
		it('画面種別を認識できない画面からの削除は遮断する（AC-039）', async () => {
			const t = setup();
			await expect(
				t.evaluate({
					screen: {
						viewType: 'OTHER',
						currentFolderId: null,
						breadcrumbIds: [],
						breadcrumbComplete: false,
					},
				}),
			).resolves.toEqual({ status: 'UNKNOWN', decision: 'DENY' });
			expect(t.fake.only().at(-1)).toBe('DENIED');
			expect(t.completedLog()).toMatchObject({
				result: 'BLOCKED',
				errorCode: 'PROTECTION_UNKNOWN',
			});
		});

		it('所属フォルダを読み取れない画面でも、アカウントを特定できなければ遮断する', async () => {
			const t = setup();
			t.accounts.clear();
			await expect(t.evaluate({ screen: SEARCH_SCREEN })).resolves.toEqual({
				status: 'UNKNOWN',
				decision: 'DENY',
			});
			expect(t.completedLog()).toMatchObject({ errorCode: 'ACCOUNT_UNRESOLVED' });
			expect(t.openAuthPage).not.toHaveBeenCalled();
		});

		it('保護判定がタイムアウトしたら遮断し、ログに記録する（AC-040）', async () => {
			vi.useFakeTimers();
			const t = setup({
				listRules: () => new Promise<ProtectedResource[]>(() => undefined),
				evaluationTimeoutMs: 10_000,
			});
			const pending = t.evaluate();
			await vi.advanceTimersByTimeAsync(10_000);

			await expect(pending).resolves.toEqual({ status: 'UNKNOWN', decision: 'DENY' });
			expect(t.fake.onlyResult()).toEqual({ status: 'DENIED', result: 'TIMEOUT' });
			expect(t.completedLog()).toMatchObject({
				result: 'TIMEOUT',
				errorCode: 'PROTECTION_UNKNOWN',
			});
			expect(t.events('protection.evaluate_deletion')).toEqual([
				expect.objectContaining({ result: 'TIMEOUT' }),
			]);
		});

		it('処理中の例外では拒否し、FAILED として記録する', async () => {
			const t = setup();
			t.loadProtectionRevision.mockRejectedValueOnce(new AppError('STORAGE_READ_FAILED', 'boom'));

			await expect(t.evaluate()).resolves.toEqual({ status: 'UNKNOWN', decision: 'DENY' });
			expect(t.fake.onlyResult()).toEqual({ status: 'FAILED', result: 'FAILURE' });
			expect(t.completedLog()).toMatchObject({ errorCode: 'STORAGE_READ_FAILED' });
		});

		it('アカウントを特定できない・一致しない場合は拒否する', async () => {
			const unresolved = setup();
			unresolved.accounts.clear();
			await expect(unresolved.evaluate()).resolves.toEqual({ status: 'UNKNOWN', decision: 'DENY' });
			expect(unresolved.completedLog()).toMatchObject({ errorCode: 'ACCOUNT_UNRESOLVED' });

			const nullAccount = setup();
			await expect(nullAccount.evaluate({ accountId: null })).resolves.toMatchObject({
				decision: 'DENY',
			});

			const mismatch = setup();
			await expect(mismatch.evaluate({ accountId: 'account-2' })).resolves.toMatchObject({
				decision: 'DENY',
			});
			expect(mismatch.completedLog()).toMatchObject({ errorCode: 'ACCOUNT_MISMATCH' });
		});

		it('画面情報から判定できない操作種別は拒否する', async () => {
			const t = setup({ rules: [] });
			await expect(t.evaluate({ operation: 'MOVE' })).resolves.toEqual({
				status: 'UNKNOWN',
				decision: 'DENY',
			});
			expect(t.completedLog()).toMatchObject({ errorCode: 'PROTECTION_UNKNOWN' });
		});

		it('処理中の操作と同じ識別子の判定要求は拒否する', async () => {
			const t = setup();
			await t.evaluate();
			await expect(t.evaluate()).resolves.toEqual({ status: 'UNKNOWN', decision: 'DENY' });
			expect(t.orchestrator.getStatus(OPERATION_ID)).toBe('AUTH_REQUIRED');
			expect(t.events(OPERATION_FLOW_EVENTS.duplicate)).toHaveLength(1);
		});

		it('認証画面を開けない場合は拒否する', async () => {
			const t = setup();
			t.openAuthPage.mockRejectedValueOnce(new Error('window failed'));
			await expect(t.evaluate()).resolves.toEqual({ status: 'UNKNOWN', decision: 'DENY' });
			expect(t.fake.onlyResult()).toEqual({ status: 'FAILED', result: 'FAILURE' });
		});
	});
});
