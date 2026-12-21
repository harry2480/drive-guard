import {
	createDashboardDataSource,
	DASHBOARD_EVENTS,
	type DashboardDataPorts,
} from '@/src/dashboard/dashboard-data-source';
import { AppError } from '@/src/errors/app-error';
import type { Logger } from '@/src/logging/logger';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { OperationRecord } from '@/src/schemas/operation-record';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeLogQuerySource } from '../helpers/fake-log-query-source';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

const NOW = Date.parse('2026-01-08T00:00:00.000Z');

const account: GoogleAccount = {
	id: 'account-1',
	email: 'user@example.com',
	displayName: null,
	firstSeenAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: null,
	identificationStatus: 'identified',
};

const operationRecord = (n: number, startedAt: string): OperationRecord => ({
	id: uuid(n),
	traceId: uuid(100 + n),
	accountId: 'account-1',
	operation: 'TRASH',
	resourceIds: ['resource-1'],
	status: 'COMPLETED',
	startedAt,
	completedAt: null,
	lastUpdatedAt: startedAt,
	result: 'SUCCESS',
});

const createPorts = (overrides: Partial<DashboardDataPorts> = {}) => {
	const logQuery = new FakeLogQuerySource();
	const ports: DashboardDataPorts = {
		loadExtensionState: async () => 'ACTIVE',
		countProtectedResources: async () => 2,
		listAccounts: async () => [account],
		listOperationRecords: async () => [],
		loadLastDiagnosticAt: async () => null,
		logQuery,
		logStats: { count: async () => 10, getLogicalSize: async () => 2048 },
		...overrides,
	};
	return { ports, logQuery };
};

const createFakeLogger = () => ({
	log: vi.fn<Logger['log']>().mockResolvedValue(logEntry(999)),
});

const createSource = (ports: DashboardDataPorts, logger = createFakeLogger(), countCap = 1000) =>
	createDashboardDataSource({
		ports,
		logger,
		now: () => NOW,
		extensionVersion: '1.2.3',
		logLimits: { maxCount: 100_000, maxBytes: 100 * 1024 * 1024 },
		countCap,
	});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('createDashboardDataSource', () => {
	it('要件 13.2 の各項目を取得元から集計する', async () => {
		const records = [
			operationRecord(1, '2026-01-01T00:00:00.000Z'),
			operationRecord(2, '2026-01-07T00:00:00.000Z'),
			operationRecord(3, '2026-01-03T00:00:00.000Z'),
		];
		const { ports, logQuery } = createPorts({
			listOperationRecords: async () => records,
			loadLastDiagnosticAt: async () => '2026-01-05T00:00:00.000Z',
		});
		logQuery.entries = [
			logEntry(1, { timestamp: '2026-01-07T00:00:00.000Z', result: 'BLOCKED' }),
			logEntry(2, { timestamp: '2026-01-06T00:00:00.000Z', result: 'BLOCKED' }),
			// 集計期間（7日間）より前の遮断は数えない
			logEntry(3, { timestamp: '2025-12-31T00:00:00.000Z', result: 'BLOCKED' }),
			logEntry(4, {
				timestamp: '2026-01-07T00:00:00.000Z',
				category: 'AUTH',
				operation: null,
				result: 'FAILURE',
			}),
		];

		const snapshot = await createSource(ports).load();

		expect(snapshot.extensionState).toEqual({ status: 'ready', value: 'ACTIVE' });
		expect(snapshot.protectedResourceCount).toEqual({ status: 'ready', value: 2 });
		expect(snapshot.accounts).toEqual({
			status: 'ready',
			value: [
				{
					id: 'account-1',
					email: 'user@example.com',
					displayName: null,
					identificationStatus: 'identified',
				},
			],
		});
		// 最近の操作は開始日時の新しい順
		expect(
			snapshot.recentOperations.status === 'ready' &&
				snapshot.recentOperations.value.map((operation) => operation.id),
		).toEqual([uuid(2), uuid(3), uuid(1)]);
		expect(snapshot.recentBlockedCount).toEqual({
			status: 'ready',
			value: { count: 2, capped: false },
		});
		expect(snapshot.recentAuthFailureCount).toEqual({
			status: 'ready',
			value: { count: 1, capped: false },
		});
		expect(snapshot.unresolvedIssues).toEqual({ status: 'ready', value: [] });
		expect(snapshot.logStorage).toEqual({
			status: 'ready',
			value: { entryCount: 10, bytes: 2048, maxCount: 100_000, maxBytes: 100 * 1024 * 1024 },
		});
		expect(snapshot.lastDiagnosticAt).toEqual({
			status: 'ready',
			value: '2026-01-05T00:00:00.000Z',
		});
		expect(snapshot.extensionVersion).toBe('1.2.3');
		expect(snapshot.recentPeriodDays).toBe(7);
		// 件数の集計は上限件数までしか読まない（NFR-002）
		expect(logQuery.requests.every((request) => request.limit <= 1000)).toBe(true);
	});

	it('件数が上限を超える場合は上限到達として返す', async () => {
		const { ports, logQuery } = createPorts();
		logQuery.entries = [1, 2, 3].map((n) =>
			logEntry(n, { timestamp: '2026-01-07T00:00:00.000Z', result: 'BLOCKED' }),
		);
		const snapshot = await createSource(ports, createFakeLogger(), 2).load();
		expect(snapshot.recentBlockedCount).toEqual({
			status: 'ready',
			value: { count: 2, capped: true },
		});
	});

	it('異常状態では最新の状態変更ログから未解消のエラーを求める', async () => {
		const { ports, logQuery } = createPorts({ loadExtensionState: async () => 'DEGRADED' });
		logQuery.entries = [
			logEntry(1, {
				timestamp: '2026-01-07T00:00:00.000Z',
				category: 'SYSTEM',
				module: 'extension-state',
				event: 'extension_state.changed',
				operation: null,
				result: 'SUCCESS',
				context: {
					state: 'DEGRADED',
					issueSources: ['LOG_PERSISTENCE'],
					issueSource: 'LOG_PERSISTENCE',
					issueErrorCode: 'LOG_PERSIST_FAILED',
				},
			}),
		];
		const snapshot = await createSource(ports).load();
		expect(snapshot.unresolvedIssues).toEqual({
			status: 'ready',
			value: [{ source: 'LOG_PERSISTENCE', errorCode: 'LOG_PERSIST_FAILED' }],
		});
	});

	it('取得に失敗した項目だけを unavailable にし、失敗を共通 Logger に記録する', async () => {
		const logger = createFakeLogger();
		const { ports } = createPorts({
			countProtectedResources: async () => {
				throw new AppError('STORAGE_READ_FAILED', 'read failed');
			},
		});
		const snapshot = await createSource(ports, logger).load();

		expect(snapshot.protectedResourceCount).toEqual({
			status: 'unavailable',
			errorCode: 'STORAGE_READ_FAILED',
		});
		expect(snapshot.accounts.status).toBe('ready');
		expect(logger.log).toHaveBeenCalledWith(
			expect.objectContaining({
				level: 'WARN',
				event: DASHBOARD_EVENTS.sectionLoadFailed,
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
				context: { section: 'protectedResourceCount' },
			}),
		);
	});

	it('状態を取得できない場合は未解消のエラーも unavailable にする（異常がないように見せない）', async () => {
		const { ports } = createPorts({
			loadExtensionState: async () => {
				throw new AppError('STORAGE_READ_FAILED', 'missing');
			},
		});
		const snapshot = await createSource(ports).load();
		expect(snapshot.extensionState.status).toBe('unavailable');
		expect(snapshot.unresolvedIssues).toEqual({
			status: 'unavailable',
			errorCode: 'STORAGE_READ_FAILED',
		});
	});

	it('失敗の記録自体に失敗してもコンソールに残し、reject しない', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		const logger = { log: vi.fn<Logger['log']>().mockRejectedValue(new Error('log failed')) };
		const { ports } = createPorts({
			loadLastDiagnosticAt: async () => {
				throw new Error('boom');
			},
		});
		const snapshot = await createSource(ports, logger).load();
		expect(snapshot.lastDiagnosticAt.status).toBe('unavailable');
		expect(consoleError).toHaveBeenCalled();
	});
});
