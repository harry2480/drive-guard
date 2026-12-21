import {
	createAuthorizationManager,
	GRANT_RETENTION_MS,
	GRANT_TTL_MS,
} from '@/src/authorization/authorization-manager';
import type { GrantBinding } from '@/src/authorization/grant-binding';
import { AppError } from '@/src/errors/app-error';
import { createLogger } from '@/src/logging/logger';
import type { LogSink } from '@/src/logging/log-sink';
import { AuthorizationGrantSchema } from '@/src/schemas/authorization-grant';
import type { LogEntry } from '@/src/schemas/log-entry';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const BASE_TIME = Date.parse('2026-01-01T00:00:00.000Z');

const binding: GrantBinding = {
	accountId: 'account-1',
	resourceIds: ['file-b', 'file-a'],
	operation: 'TRASH',
	tabId: 7,
	documentId: 'document-1',
	operationId: uuid(9001),
	targetSnapshotHash: 'hash-1',
	policyRevision: 3,
};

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

	events(): string[] {
		return this.entries.map((entry) => entry.event);
	}
}

const setup = () => {
	let time = BASE_TIME;
	let logId = 0;
	let grantId = 0;
	const sink = new ControllableLogSink();
	const logger = createLogger({
		module: 'authorization',
		sink,
		extensionVersion: '1.0.0',
		now: () => time,
		generateId: () => uuid(++logId),
	});
	const deps = {
		logger,
		now: () => time,
		generateId: () => uuid(5000 + ++grantId),
	};
	const manager = createAuthorizationManager(deps);
	return {
		manager,
		sink,
		deps,
		setTime: (value: number) => {
			time = value;
		},
		advance: (ms: number) => {
			time += ms;
		},
	};
};

const issueOk = async (ctx: ReturnType<typeof setup>, input: GrantBinding = binding) => {
	const result = await ctx.manager.issue(input);
	if (!result.ok) {
		throw new Error(`issue failed: ${result.errorCode}`);
	}
	return result.grant;
};

describe('createAuthorizationManager: 発行', () => {
	it('操作の文脈・発行日時・期限に紐付いた許可を発行し、発行ログを残す', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);

		expect(AuthorizationGrantSchema.safeParse(grant).success).toBe(true);
		expect(grant).toEqual({
			id: uuid(5001),
			accountId: 'account-1',
			resourceIds: ['file-a', 'file-b'],
			operation: 'TRASH',
			tabId: 7,
			documentId: 'document-1',
			operationId: uuid(9001),
			targetSnapshotHash: 'hash-1',
			policyRevision: 3,
			issuedAt: '2026-01-01T00:00:00.000Z',
			expiresAt: '2026-01-01T00:00:30.000Z',
			consumedAt: null,
		});
		expect(ctx.sink.entries).toHaveLength(1);
		expect(ctx.sink.entries[0]).toMatchObject({
			event: 'grant.issued',
			category: 'AUTHORIZATION',
			result: 'SUCCESS',
			operationId: uuid(9001),
			accountId: 'account-1',
			context: { grantId: uuid(5001), tabId: 7, documentId: 'document-1', policyRevision: 3 },
		});
	});

	it('有効期限は30秒（AC-026）', () => {
		expect(GRANT_TTL_MS).toBe(30_000);
	});

	it('返した許可を書き換えても内部の許可には影響しない', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		expect(Object.isFrozen(grant)).toBe(true);
		expect(() => {
			(grant as { consumedAt: string | null }).consumedAt = 'x';
		}).toThrow(TypeError);
		expect((await ctx.manager.consume(grant.id, binding)).ok).toBe(true);
	});

	it('入力が不正な場合は発行せず GRANT_MISMATCH を返して記録する', async () => {
		const ctx = setup();
		const result = await ctx.manager.issue({ ...binding, tabId: -1 });
		expect(result).toEqual({ ok: false, errorCode: 'GRANT_MISMATCH' });
		expect(ctx.sink.entries[0]).toMatchObject({
			event: 'grant.issue_rejected',
			result: 'BLOCKED',
			errorCode: 'GRANT_MISMATCH',
			context: { reason: 'invalid_binding' },
		});
	});

	it('生成した許可が検証に通らない場合は発行しない（Fail Closed）', async () => {
		const ctx = setup();
		const manager = createAuthorizationManager({ ...ctx.deps, generateId: () => 'not-a-uuid' });
		const result = await manager.issue(binding);
		expect(result).toEqual({ ok: false, errorCode: 'GRANT_MISMATCH' });
		expect(ctx.sink.entries[0]).toMatchObject({
			event: 'grant.issue_rejected',
			context: { reason: 'invalid_grant' },
		});
	});

	it('発行ログを永続化できない場合は許可を発行しない（AC-045）', async () => {
		const ctx = setup();
		ctx.sink.failing = true;
		const result = await ctx.manager.issue(binding);
		expect(result).toEqual({ ok: false, errorCode: 'LOG_PERSIST_FAILED' });

		// 発行されていないため、ログが回復してもこの ID では消費できない
		ctx.sink.failing = false;
		expect(await ctx.manager.consume(uuid(5001), binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
	});
});

describe('createAuthorizationManager: 消費', () => {
	it('文脈が一致し期限内なら1回だけ消費でき、消費日時と消費ログを残す', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		ctx.advance(10_000);

		const result = await ctx.manager.consume(grant.id, {
			...binding,
			resourceIds: ['file-a', 'file-b'],
		});
		expect(result.ok).toBe(true);
		expect(result.ok && result.grant.consumedAt).toBe('2026-01-01T00:00:10.000Z');
		expect(ctx.sink.events()).toEqual(['grant.issued', 'grant.consumed']);
		expect(ctx.sink.entries[1]).toMatchObject({ result: 'SUCCESS', errorCode: null });
	});

	it('同時に消費しても1回だけ成功する（AC-037）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);

		const results = await Promise.all(
			Array.from({ length: 5 }, () => ctx.manager.consume(grant.id, binding)),
		);
		expect(results.filter((result) => result.ok)).toHaveLength(1);
		expect(results.filter((result) => !result.ok)).toEqual(
			Array.from({ length: 4 }, () => ({ ok: false, errorCode: 'GRANT_CONSUMED' })),
		);
	});

	it('消費済みの許可を同じ操作で再度使うと GRANT_CONSUMED を返して記録する', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		await ctx.manager.consume(grant.id, binding);

		expect(await ctx.manager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_CONSUMED',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({
			event: 'grant.consume_rejected',
			category: 'AUTHORIZATION',
			result: 'BLOCKED',
			errorCode: 'GRANT_CONSUMED',
			context: { grantId: grant.id },
		});
	});

	it('消費済みの許可を別の操作で再利用すると GRANT_REPLAY_DETECTED を返して記録する（AC-023）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		await ctx.manager.consume(grant.id, binding);

		const replay = { ...binding, operationId: uuid(9002), resourceIds: ['file-z'] };
		expect(await ctx.manager.consume(grant.id, replay)).toEqual({
			ok: false,
			errorCode: 'GRANT_REPLAY_DETECTED',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({
			event: 'grant.consume_rejected',
			category: 'SECURITY',
			level: 'ERROR',
			errorCode: 'GRANT_REPLAY_DETECTED',
			operationId: uuid(9002),
			context: { mismatchedFields: ['operationId', 'resourceIds'] },
		});
	});

	it.each<[string, Partial<GrantBinding>]>([
		['他のタブ（AC-027）', { tabId: 8 }],
		['他のアカウント', { accountId: 'account-2' }],
		['他の操作種別', { operation: 'PERMANENT_DELETE' }],
		['他のドキュメント', { documentId: 'document-2' }],
		['他の操作識別子', { operationId: uuid(9002) }],
		['対象リソース集合の変更', { resourceIds: ['file-a'] }],
		['操作スナップショットの変更', { targetSnapshotHash: 'hash-2' }],
		['保護設定リビジョンの変更', { policyRevision: 4 }],
	])('%s では GRANT_MISMATCH を返し、許可は未消費のまま残る', async (_label, patch) => {
		const ctx = setup();
		const grant = await issueOk(ctx);

		expect(await ctx.manager.consume(grant.id, { ...binding, ...patch })).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
		const mismatchedField = Object.keys(patch)[0];
		expect(ctx.sink.entries.at(-1)).toMatchObject({
			event: 'grant.consume_rejected',
			category: 'AUTHORIZATION',
			errorCode: 'GRANT_MISMATCH',
			context: { mismatchedFields: [mismatchedField] },
		});
		// 本来の操作では引き続き消費できる
		expect((await ctx.manager.consume(grant.id, binding)).ok).toBe(true);
	});

	it('入力が不正な場合は GRANT_MISMATCH を返す', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		expect(await ctx.manager.consume('not-a-uuid', binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
		expect(await ctx.manager.consume(grant.id, { ...binding, tabId: 'x' })).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({ context: { reason: 'invalid_input' } });
	});

	it('存在しない許可は GRANT_MISMATCH を返す', async () => {
		const ctx = setup();
		expect(await ctx.manager.consume(uuid(5999), binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({ context: { reason: 'unknown_grant' } });
	});

	it('期限の直前までは消費でき、30秒経過した時点で GRANT_EXPIRED を返す（AC-026）', async () => {
		const ctx = setup();
		const fresh = await issueOk(ctx);
		ctx.advance(GRANT_TTL_MS - 1);
		expect((await ctx.manager.consume(fresh.id, binding)).ok).toBe(true);

		const other = { ...binding, operationId: uuid(9003) };
		const expiring = await issueOk(ctx, other);
		ctx.advance(GRANT_TTL_MS);
		expect(await ctx.manager.consume(expiring.id, other)).toEqual({
			ok: false,
			errorCode: 'GRANT_EXPIRED',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({
			errorCode: 'GRANT_EXPIRED',
			context: { reason: 'expired' },
		});
	});

	it('時刻が発行時より巻き戻った場合は GRANT_EXPIRED を返す（Fail Closed）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		ctx.setTime(BASE_TIME - 1);
		expect(await ctx.manager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_EXPIRED',
		});
		expect(ctx.sink.entries.at(-1)).toMatchObject({ context: { reason: 'clock_rewound' } });
	});

	it('消費ログを永続化できない場合は許可せず、許可は消費済みのまま復活しない（AC-045）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		ctx.sink.failing = true;
		expect(await ctx.manager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'LOG_PERSIST_FAILED',
		});

		ctx.sink.failing = false;
		expect(await ctx.manager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_CONSUMED',
		});
	});

	it('消費後に操作が失敗しても許可は復活しない（FR-014）', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		expect((await ctx.manager.consume(grant.id, binding)).ok).toBe(true);
		// 操作の失敗を通知する経路は持たず、再度の消費は拒否される
		expect((await ctx.manager.consume(grant.id, binding)).ok).toBe(false);
	});

	it('拒否ログを永続化できなくても拒否結果は変わらない', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		ctx.sink.failing = true;
		expect(await ctx.manager.consume(grant.id, { ...binding, tabId: 8 })).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
	});
});

describe('createAuthorizationManager: メモリ上の保持', () => {
	it('許可はインスタンスのメモリにのみ保持し、再生成（Service Worker 再起動）後は使えない', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		const restarted = createAuthorizationManager(ctx.deps);
		expect(await restarted.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
	});

	it('保持期間内は消費済みの許可を覚えておき、経過後の発行時に掃除する', async () => {
		const ctx = setup();
		const grant = await issueOk(ctx);
		await ctx.manager.consume(grant.id, binding);

		ctx.advance(GRANT_TTL_MS + GRANT_RETENTION_MS);
		await issueOk(ctx, { ...binding, operationId: uuid(9004) });
		expect(await ctx.manager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_CONSUMED',
		});

		ctx.advance(1);
		await issueOk(ctx, { ...binding, operationId: uuid(9005) });
		expect(await ctx.manager.consume(grant.id, binding)).toEqual({
			ok: false,
			errorCode: 'GRANT_MISMATCH',
		});
	});
});
