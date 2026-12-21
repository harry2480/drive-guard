import { describe, expect, it, vi } from 'vitest';
import {
	createAuthorizationManager,
	GRANT_TTL_MS,
} from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import { AppError } from '@/src/errors/app-error';
import type { LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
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

const BASE_TIME = Date.parse('2026-03-01T00:00:00.000Z');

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

	gateEntries(): LogEntry[] {
		return this.entries.filter((entry) => entry.event === SETTINGS_CHANGE_EVENT);
	}
}

const removeChange = {
	kind: 'REMOVE_PROTECTED_RESOURCE',
	accountId: 'account-1',
	resourceId: 'folder-1',
} as const;

/** 保護対象の解除に対応する認証許可の文脈 */
const removeBinding: GrantBinding = {
	accountId: 'account-1',
	resourceIds: ['folder-1'],
	operation: 'REMOVE_PROTECTION',
	tabId: 3,
	documentId: 'options-document',
	operationId: uuid(9001),
	targetSnapshotHash: 'hash-1',
	policyRevision: 5,
};

const setup = () => {
	let time = BASE_TIME;
	let id = 0;
	const sink = new ControllableLogSink();
	const logger = createLogger({
		module: 'operations',
		sink,
		extensionVersion: '1.0.0',
		now: () => time,
		generateId: () => uuid(++id),
	});
	const authorizationManager = createAuthorizationManager({
		logger,
		now: () => time,
		generateId: () => uuid(++id),
	});
	const gate = createSettingsChangeGate({ authorizationManager, logger });
	const issue = async (binding: GrantBinding) => {
		const issued = await authorizationManager.issue(binding);
		if (!issued.ok) throw new Error('認証許可を発行できない');
		return issued.grant.id;
	};
	return {
		gate,
		sink,
		issue,
		authorizationManager,
		advance: (ms: number) => {
			time += ms;
		},
	};
};

describe('createSettingsChangeGate', () => {
	it('保護を弱めない変更は認証なしで適用する', async () => {
		const { gate, sink } = setup();
		const applyChange = vi.fn(() => Promise.resolve('added'));
		const result = await gate.apply(
			{ kind: 'ADD_PROTECTED_RESOURCE', accountId: 'account-1', resourceId: 'folder-1' },
			null,
			applyChange,
		);
		expect(result).toMatchObject({ status: 'applied', value: 'added' });
		expect(applyChange).toHaveBeenCalledTimes(1);
		expect(sink.gateEntries().map((entry) => entry.result)).toEqual(['STARTED', 'SUCCESS']);
	});

	it('認証が必要な変更は、認証許可がなければ適用せずに auth_required を返す', async () => {
		const { gate, sink } = setup();
		const applyChange = vi.fn(() => Promise.resolve());
		const result = await gate.apply(removeChange, null, applyChange);
		expect(result).toMatchObject({
			status: 'auth_required',
			evaluation: {
				operationType: 'REMOVE_PROTECTION',
				scope: { accountId: 'account-1', resourceIds: ['folder-1'] },
			},
		});
		expect(applyChange).not.toHaveBeenCalled();
		expect(sink.gateEntries().at(-1)).toMatchObject({
			result: 'BLOCKED',
			resourceIds: ['folder-1'],
		});
	});

	it('認証許可を消費できた場合だけ変更を適用し、同じ許可は再利用できない', async () => {
		const { gate, issue } = setup();
		const grantId = await issue(removeBinding);
		const applyChange = vi.fn(() => Promise.resolve('removed'));

		const first = await gate.apply(removeChange, { grantId, binding: removeBinding }, applyChange);
		expect(first).toMatchObject({ status: 'applied', value: 'removed' });

		const second = await gate.apply(removeChange, { grantId, binding: removeBinding }, applyChange);
		expect(second).toMatchObject({ status: 'rejected', errorCode: 'GRANT_CONSUMED' });
		expect(applyChange).toHaveBeenCalledTimes(1);
	});

	it('Google アカウントに属さない設定変更は、種類ごとの設定範囲の許可で適用する', async () => {
		const { gate, issue } = setup();
		const binding: GrantBinding = {
			...removeBinding,
			accountId: SETTINGS_SCOPE_ACCOUNT_ID,
			resourceIds: [settingsScopeResourceId('DELETE_LOGS')],
			operation: 'DELETE_LOGS',
		};
		const grantId = await issue(binding);
		const result = await gate.apply({ kind: 'DELETE_LOGS' }, { grantId, binding }, () =>
			Promise.resolve('deleted'),
		);
		expect(result).toMatchObject({ status: 'applied', value: 'deleted' });
	});

	it.each<[string, Partial<GrantBinding>]>([
		['操作種別が異なる', { operation: 'REDUCE_PROTECTION' }],
		['アカウントが異なる', { accountId: 'account-2' }],
		['対象リソースが異なる', { resourceIds: ['folder-2'] }],
		['対象リソースが多い', { resourceIds: ['folder-1', 'folder-2'] }],
	])('%s許可は消費せずに拒否する', async (_label, override) => {
		const { gate, issue } = setup();
		const binding: GrantBinding = { ...removeBinding, ...override };
		const grantId = await issue(binding);
		const applyChange = vi.fn(() => Promise.resolve());

		const result = await gate.apply(removeChange, { grantId, binding }, applyChange);
		expect(result).toMatchObject({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
		expect(applyChange).not.toHaveBeenCalled();
	});

	it('別の対象に使おうとした許可は拒否され、文脈変更として失効する（FR-015）', async () => {
		const { gate, issue, authorizationManager } = setup();
		const grantId = await issue(removeBinding);
		const applyChange = vi.fn(() => Promise.resolve());
		const result = await gate.apply(
			{ ...removeChange, resourceId: 'folder-2' },
			{ grantId, binding: { ...removeBinding, resourceIds: ['folder-2'] } },
			applyChange,
		);
		expect(result).toMatchObject({ status: 'rejected' });
		expect(applyChange).not.toHaveBeenCalled();
		await expect(authorizationManager.consume(grantId, removeBinding)).resolves.toMatchObject({
			ok: false,
			errorCode: 'GRANT_EXPIRED',
		});
	});

	it('不正な許可の文脈は拒否する', async () => {
		const { gate } = setup();
		const applyChange = vi.fn(() => Promise.resolve());
		const result = await gate.apply(
			removeChange,
			{ grantId: uuid(1), binding: { operation: 'REMOVE_PROTECTION' } },
			applyChange,
		);
		expect(result).toMatchObject({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
		expect(applyChange).not.toHaveBeenCalled();
	});

	it('発行されていない許可は拒否する', async () => {
		const { gate } = setup();
		const applyChange = vi.fn(() => Promise.resolve());
		const result = await gate.apply(
			removeChange,
			{ grantId: uuid(4242), binding: removeBinding },
			applyChange,
		);
		expect(result).toMatchObject({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
		expect(applyChange).not.toHaveBeenCalled();
	});

	it('期限切れの許可は拒否する', async () => {
		const { gate, issue, advance } = setup();
		const grantId = await issue(removeBinding);
		advance(GRANT_TTL_MS);
		const applyChange = vi.fn(() => Promise.resolve());
		const result = await gate.apply(removeChange, { grantId, binding: removeBinding }, applyChange);
		expect(result).toMatchObject({ status: 'rejected', errorCode: 'GRANT_EXPIRED' });
		expect(applyChange).not.toHaveBeenCalled();
	});

	it('不正な変更は許可があっても適用しない', async () => {
		const { gate, sink } = setup();
		const applyChange = vi.fn(() => Promise.resolve());
		const result = await gate.apply({ kind: 'REMOVE_PROTECTED_RESOURCE' }, null, applyChange);
		expect(result).toMatchObject({ status: 'rejected', errorCode: 'PROTECTION_UNKNOWN' });
		expect(applyChange).not.toHaveBeenCalled();
		expect(sink.gateEntries().at(-1)).toMatchObject({
			result: 'BLOCKED',
			errorCode: 'PROTECTION_UNKNOWN',
		});
	});

	it('適用に失敗した場合は記録して reject し、許可は消費済みのまま', async () => {
		const { gate, issue, sink } = setup();
		const grantId = await issue(removeBinding);
		const failure = new AppError('STORAGE_WRITE_FAILED', 'write failed');
		await expect(
			gate.apply(removeChange, { grantId, binding: removeBinding }, () => Promise.reject(failure)),
		).rejects.toBe(failure);
		expect(sink.gateEntries().at(-1)).toMatchObject({
			result: 'FAILURE',
			errorCode: 'STORAGE_WRITE_FAILED',
		});

		const retry = await gate.apply(removeChange, { grantId, binding: removeBinding }, () =>
			Promise.resolve(),
		);
		expect(retry).toMatchObject({ status: 'rejected', errorCode: 'GRANT_CONSUMED' });
	});

	it('開始ログを記録できない場合は変更を適用しない', async () => {
		const { gate, sink } = setup();
		sink.failing = true;
		const applyChange = vi.fn(() => Promise.resolve());
		await expect(
			gate.apply(
				{ kind: 'ADD_PROTECTED_RESOURCE', accountId: 'account-1', resourceId: 'folder-1' },
				null,
				applyChange,
			),
		).rejects.toThrow();
		expect(applyChange).not.toHaveBeenCalled();
	});
});
