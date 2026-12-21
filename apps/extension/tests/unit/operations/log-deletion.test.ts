import { describe, expect, it, vi } from 'vitest';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import { AppError } from '@/src/errors/app-error';
import type { DeleteLogsInRange } from '@/src/logging/indexed-db-log-deleter';
import type { LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createLogDeletionService, LOG_DELETION_EVENT } from '@/src/operations/log-deletion';
import {
	createSettingsChangeGate,
	SETTINGS_CHANGE_EVENT,
} from '@/src/operations/settings-change-gate';
import {
	SETTINGS_SCOPE_ACCOUNT_ID,
	settingsScopeResourceId,
} from '@/src/protection/evaluate-settings-change';
import type { LogEntry } from '@/src/schemas/log-entry';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const NOW = Date.parse('2026-06-01T12:00:00.000Z');

/** 書き込みの成否を切り替えられる LogSink */
class ControllableLogSink implements LogSink {
	readonly entries: LogEntry[] = [];
	failing = false;

	write(entry: LogEntry): Promise<void> {
		if (this.failing) {
			return Promise.reject(new AppError('LOG_PERSIST_FAILED', 'IndexedDB unavailable'));
		}
		this.entries.push(entry);
		return Promise.resolve();
	}

	deletionEntries(): LogEntry[] {
		return this.entries.filter((entry) => entry.event === LOG_DELETION_EVENT);
	}
}

/** ログ削除の認証許可の文脈（追加認証画面で発行される想定） */
const deleteLogsBinding: GrantBinding = {
	accountId: SETTINGS_SCOPE_ACCOUNT_ID,
	resourceIds: [settingsScopeResourceId('DELETE_LOGS')],
	operation: 'DELETE_LOGS',
	tabId: 3,
	documentId: 'options-document',
	operationId: uuid(9001),
	targetSnapshotHash: 'hash-1',
	policyRevision: 5,
};

const setup = (deleteImpl?: DeleteLogsInRange) => {
	let id = 0;
	const sink = new ControllableLogSink();
	const logger = createLogger({
		module: 'operations',
		sink,
		extensionVersion: '1.0.0',
		now: () => NOW,
		generateId: () => uuid(++id),
	});
	const authorizationManager = createAuthorizationManager({
		logger,
		now: () => NOW,
		generateId: () => uuid(++id),
	});
	const gate = createSettingsChangeGate({ authorizationManager, logger });
	const deleteLogsInRange = vi.fn<DeleteLogsInRange>(deleteImpl ?? (() => Promise.resolve(7)));
	const service = createLogDeletionService({ gate, deleteLogsInRange, logger, now: () => NOW });
	const issue = async (binding: GrantBinding = deleteLogsBinding) => {
		const issued = await authorizationManager.issue(binding);
		if (!issued.ok) throw new Error('認証許可を発行できない');
		return issued.grant.id;
	};
	return { service, sink, deleteLogsInRange, issue };
};

const range = { from: '2026-05-01T00:00:00.000Z', to: '2026-05-31T23:59:59.999Z' };

describe('createLogDeletionService', () => {
	describe('追加認証の要求（AC-064）', () => {
		it('認証許可がなければ削除せず、認証許可を紐付ける範囲を返す', async () => {
			const { service, deleteLogsInRange, sink } = setup();
			const result = await service.deleteLogs({ range, authorization: null });

			expect(result).toEqual({
				status: 'auth_required',
				scope: {
					accountId: SETTINGS_SCOPE_ACCOUNT_ID,
					resourceIds: [settingsScopeResourceId('DELETE_LOGS')],
				},
			});
			expect(deleteLogsInRange).not.toHaveBeenCalled();
			expect(sink.deletionEntries()).toMatchObject([
				{ result: 'BLOCKED', operation: 'DELETE_LOGS', context: { reason: 'auth_required' } },
			]);
		});

		it('ログ削除の認証許可を消費できた場合だけ削除し、同じ許可は再利用できない', async () => {
			const { service, deleteLogsInRange, issue } = setup();
			const grantId = await issue();
			const authorization = { grantId, binding: deleteLogsBinding };

			const first = await service.deleteLogs({ range, authorization });
			expect(first).toMatchObject({ status: 'deleted', deletedCount: 7 });

			const second = await service.deleteLogs({ range, authorization });
			expect(second).toEqual({ status: 'rejected', errorCode: 'GRANT_CONSUMED' });
			expect(deleteLogsInRange).toHaveBeenCalledTimes(1);
		});

		it('別の設定変更のための認証許可では削除しない', async () => {
			const { service, deleteLogsInRange, issue } = setup();
			const binding: GrantBinding = {
				...deleteLogsBinding,
				resourceIds: [settingsScopeResourceId('RESET_CONFIG')],
				operation: 'RESET_CONFIG',
			};
			const grantId = await issue(binding);

			const result = await service.deleteLogs({ range, authorization: { grantId, binding } });
			expect(result).toEqual({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
			expect(deleteLogsInRange).not.toHaveBeenCalled();
		});
	});

	describe('削除結果の記録（FR-042）', () => {
		it('削除対象期間・削除件数・実行日時・結果を、削除後に新しいログとして記録する', async () => {
			const { service, sink, deleteLogsInRange, issue } = setup();
			const grantId = await issue();

			const result = await service.deleteLogs({
				range,
				authorization: { grantId, binding: deleteLogsBinding },
			});

			expect(result).toEqual({
				status: 'deleted',
				range,
				deletedCount: 7,
				executedAt: '2026-06-01T12:00:00.000Z',
			});
			expect(deleteLogsInRange).toHaveBeenCalledWith(range);
			const [recorded] = sink.deletionEntries();
			expect(recorded).toMatchObject({
				level: 'INFO',
				category: 'LOGGING',
				operation: 'DELETE_LOGS',
				result: 'SUCCESS',
				context: {
					rangeFrom: range.from,
					rangeTo: range.to,
					deletedCount: 7,
					executedAt: '2026-06-01T12:00:00.000Z',
				},
			});
			// 結果ログは削除の後に記録し、ゲートの記録と同じ Trace にまとめる
			const last = sink.entries.at(-1);
			expect(last?.event).toBe(LOG_DELETION_EVENT);
			const gateEntries = sink.entries.filter((entry) => entry.event === SETTINGS_CHANGE_EVENT);
			expect(gateEntries.map((entry) => entry.traceId)).toEqual([
				recorded?.traceId,
				recorded?.traceId,
			]);
		});

		it('期間の上限は実行日時の直前に切り詰め、削除処理自身の開始ログを消さない', async () => {
			const { service, deleteLogsInRange, issue } = setup();
			const grantId = await issue();

			const result = await service.deleteLogs({
				range: { from: null, to: null },
				authorization: { grantId, binding: deleteLogsBinding },
			});

			const capped = { from: null, to: '2026-06-01T11:59:59.999Z' };
			expect(deleteLogsInRange).toHaveBeenCalledWith(capped);
			expect(result).toMatchObject({ status: 'deleted', range: capped });
		});

		it('日時は ISO 8601（ミリ秒・UTC）の形式にそろえてから削除する', async () => {
			const { service, deleteLogsInRange, issue } = setup();
			const grantId = await issue();

			await service.deleteLogs({
				range: { from: '2026-05-01T00:00:00Z', to: '2026-05-02T00:00:00.5Z' },
				authorization: { grantId, binding: deleteLogsBinding },
			});

			expect(deleteLogsInRange).toHaveBeenCalledWith({
				from: '2026-05-01T00:00:00.000Z',
				to: '2026-05-02T00:00:00.500Z',
			});
		});

		it.each([
			['開始が終了より後', { from: '2026-05-02T00:00:00.000Z', to: '2026-05-01T00:00:00.000Z' }],
			['日時でない', { from: 'yesterday', to: null }],
			['期間がない', undefined],
		])('期間が不正（%s）な場合は認証許可を消費せずに拒否して記録する', async (_label, input) => {
			const { service, sink, deleteLogsInRange, issue } = setup();
			const grantId = await issue();
			const authorization = { grantId, binding: deleteLogsBinding };

			const result = await service.deleteLogs({ range: input, authorization });
			expect(result).toEqual({ status: 'rejected', errorCode: 'PROTECTION_UNKNOWN' });
			expect(deleteLogsInRange).not.toHaveBeenCalled();
			expect(sink.deletionEntries()).toMatchObject([
				{ result: 'BLOCKED', errorCode: 'PROTECTION_UNKNOWN', context: { deletedCount: 0 } },
			]);

			// 許可は消費されていないので、正しい期間では使える
			await expect(service.deleteLogs({ range, authorization })).resolves.toMatchObject({
				status: 'deleted',
			});
		});

		it('削除に失敗した場合は失敗を記録してからそのエラーで reject する', async () => {
			const failure = new AppError('STORAGE_WRITE_FAILED', 'Failed to delete log entries');
			const { service, sink, issue } = setup(() => Promise.reject(failure));
			const grantId = await issue();

			await expect(
				service.deleteLogs({ range, authorization: { grantId, binding: deleteLogsBinding } }),
			).rejects.toBe(failure);
			expect(sink.deletionEntries()).toMatchObject([
				{
					level: 'ERROR',
					result: 'FAILURE',
					errorCode: 'STORAGE_WRITE_FAILED',
					context: { rangeFrom: range.from, rangeTo: range.to, deletedCount: 0 },
				},
			]);
		});

		it('結果を記録できない場合は reject する', async () => {
			const { service, sink, issue } = setup(() => {
				sink.failing = true;
				return Promise.resolve(3);
			});
			const grantId = await issue();

			await expect(
				service.deleteLogs({ range, authorization: { grantId, binding: deleteLogsBinding } }),
			).rejects.toMatchObject({ code: 'LOG_PERSIST_FAILED' });
		});
	});
});
