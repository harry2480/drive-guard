import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { ScreenContext } from '@/src/messaging/message-contract';
import {
	createHierarchyResolutionService,
	HIERARCHY_RESOLUTION_EVENTS,
	PROTECTION_EVALUATION_TIMEOUT_MS,
} from '@/src/operations/hierarchy-resolution-service';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import type {
	ProtectedResourceRepository,
	RegisterProtectedResourceInput,
} from '@/src/storage/protected-resource-repository';

/** テスト用の固定値。実在のアカウント情報・秘密情報は含めない */
const T0 = '2026-01-01T00:00:00.000Z';
const ACCOUNT = 'account-1';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const fileRule = (overrides: Partial<ProtectedResource> = {}): ProtectedResource => ({
	id: uuid(1),
	accountId: ACCOUNT,
	resourceId: 'protected-file',
	resourceType: 'file',
	protectionMode: 'self',
	displayName: '契約書.pdf',
	createdAt: T0,
	updatedAt: T0,
	lastVerifiedAt: T0,
	verificationStatus: 'verified',
	ancestorIds: ['child', 'parent', 'root'],
	ancestorsComplete: true,
	ancestorsRecordedAt: T0,
	...overrides,
});

const screen = (overrides: Partial<ScreenContext> = {}): ScreenContext => ({
	viewType: 'FOLDER',
	currentFolderId: 'root',
	breadcrumbIds: [],
	breadcrumbComplete: true,
	...overrides,
});

type Repository = Pick<ProtectedResourceRepository, 'listByAccount' | 'register'>;

const setup = (repositoryOverrides: Partial<Repository> = {}) => {
	let time = Date.parse(T0);
	let idCount = 100;
	const sink = new InMemoryLogSink();
	const logger = createLogger({
		module: 'operations',
		sink,
		extensionVersion: '0.0.0',
		now: () => time,
		generateId: () => uuid(++idCount),
	});
	const repository: Repository = {
		listByAccount: vi.fn(() => Promise.resolve([fileRule()])),
		register: vi.fn((input: RegisterProtectedResourceInput) =>
			Promise.resolve({
				status: 'registered' as const,
				revision: 1,
				resource: fileRule({
					resourceId: input.resourceId,
					ancestorIds: [...(input.ancestors?.ancestorIds ?? [])],
					ancestorsComplete: input.ancestors?.complete ?? false,
				}),
			}),
		),
		...repositoryOverrides,
	};
	const service = createHierarchyResolutionService({ repository, logger, now: () => time });
	return {
		service,
		repository,
		sink,
		advance: (ms: number) => {
			time += ms;
		},
	};
};

const eventLogs = (sink: InMemoryLogSink, event: string) =>
	sink.entries.filter((entry) => entry.event === event);

describe('createHierarchyResolutionService', () => {
	describe('evaluateDeletion', () => {
		it('記録済み祖先チェーンで間接削除を判定し、保護判定ログを記録する（FR-028）', async () => {
			const { service, repository, sink } = setup();
			const outcome = await service.evaluateDeletion({
				accountId: ACCOUNT,
				targets: [{ accountId: ACCOUNT, resourceId: 'parent', resourceType: 'folder' }],
				screen: screen(),
			});

			expect(repository.listByAccount).toHaveBeenCalledWith(ACCOUNT, undefined);
			expect(outcome).toMatchObject({
				status: 'EVALUATED',
				impact: { decision: 'REQUIRE_AUTH', protectedCount: 1 },
			});
			const [log] = eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion);
			expect(log).toMatchObject({
				category: 'PROTECTION',
				result: 'SUCCESS',
				resourceIds: ['parent'],
				context: {
					decision: 'REQUIRE_AUTH',
					indirectResults: ['MATCHED'],
					indirectlyAffectedRuleIds: [uuid(1)],
					ancestorSources: ['screen'],
				},
			});
			expect(JSON.stringify(log)).not.toContain('契約書.pdf');
		});

		it('非保護と判定した場合も記録する', async () => {
			const { service, sink } = setup();
			const outcome = await service.evaluateDeletion({
				accountId: ACCOUNT,
				targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
				screen: screen(),
			});
			expect(outcome).toMatchObject({ status: 'EVALUATED', impact: { decision: 'ALLOW' } });
			expect(eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion)).toHaveLength(1);
		});

		it('所属フォルダを読み取れない画面で継承しうる保護があれば認証を要求し、理由をログに残す（要件 10.4）', async () => {
			const { service, sink } = setup({
				listByAccount: vi.fn(() =>
					Promise.resolve([
						fileRule(),
						fileRule({
							id: uuid(2),
							resourceId: 'protected-folder',
							resourceType: 'folder',
							protectionMode: 'recursive',
							ancestorIds: ['root'],
						}),
					]),
				),
			});
			const outcome = await service.evaluateDeletion({
				accountId: ACCOUNT,
				targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
				screen: screen({ viewType: 'RECENT', currentFolderId: null }),
			});
			expect(outcome).toMatchObject({
				status: 'EVALUATED',
				impact: {
					decision: 'REQUIRE_AUTH',
					reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
					items: [{ status: 'POSSIBLY_PROTECTED' }],
				},
			});
			const [log] = eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion);
			expect(log).toMatchObject({
				level: 'INFO',
				result: 'SUCCESS',
				context: {
					decision: 'REQUIRE_AUTH',
					reasonCode: 'FOLDER_UNOBSERVABLE_TARGET_INCLUDED',
					possiblyProtectedCount: 1,
					itemReasonCodes: ['TARGET_FOLDER_UNOBSERVABLE'],
					hierarchyUnresolvedReasons: ['VIEW_WITHOUT_FOLDER'],
				},
			});
		});

		it('フォルダ画面で表示中フォルダを特定できなければ HIERARCHY_UNRESOLVED で拒否する', async () => {
			const { service, sink } = setup();
			const outcome = await service.evaluateDeletion({
				accountId: ACCOUNT,
				targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
				screen: screen({ currentFolderId: null }),
			});
			expect(outcome).toMatchObject({
				status: 'EVALUATED',
				impact: { decision: 'DENY', items: [{ errorCode: 'HIERARCHY_UNRESOLVED' }] },
			});
			const [log] = eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion);
			expect(log).toMatchObject({
				level: 'WARN',
				result: 'BLOCKED',
				errorCode: 'PROTECTION_UNKNOWN',
				context: { hierarchyUnresolvedReasons: ['CURRENT_FOLDER_UNKNOWN'] },
			});
		});

		describe('タイムアウト（要件 10.6）', () => {
			beforeEach(() => {
				vi.useFakeTimers();
			});
			afterEach(() => {
				vi.useRealTimers();
			});

			it('保護判定全体が10秒を超えたら判定不能として拒否する', async () => {
				const { service, sink, advance } = setup({
					listByAccount: () => new Promise<ProtectedResource[]>(() => undefined),
				});
				const pending = service.evaluateDeletion({
					accountId: ACCOUNT,
					targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
					screen: screen(),
				});
				advance(PROTECTION_EVALUATION_TIMEOUT_MS);
				await vi.advanceTimersByTimeAsync(PROTECTION_EVALUATION_TIMEOUT_MS);

				expect(await pending).toEqual({
					status: 'TIMEOUT',
					durationMs: PROTECTION_EVALUATION_TIMEOUT_MS,
					decision: 'DENY',
					protectionStatus: 'UNKNOWN',
					errorCode: 'PROTECTION_UNKNOWN',
				});
				expect(eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion)).toMatchObject([
					{ result: 'TIMEOUT', errorCode: 'PROTECTION_UNKNOWN', durationMs: 10_000 },
				]);
			});

			it('10秒以内に完了すればタイムアウトしない', async () => {
				const { service } = setup({
					listByAccount: () =>
						new Promise<ProtectedResource[]>((resolve) => {
							setTimeout(() => resolve([]), PROTECTION_EVALUATION_TIMEOUT_MS - 1);
						}),
				});
				const pending = service.evaluateDeletion({
					accountId: ACCOUNT,
					targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
					screen: screen(),
				});
				await vi.advanceTimersByTimeAsync(PROTECTION_EVALUATION_TIMEOUT_MS);
				expect(await pending).toMatchObject({ status: 'EVALUATED' });
			});

			it('タイムアウト後に読み込みが失敗した場合も失敗を記録する', async () => {
				let rejectLater: (error: Error) => void = () => undefined;
				const { service, sink } = setup({
					listByAccount: () =>
						new Promise<ProtectedResource[]>((_resolve, reject) => {
							rejectLater = reject;
						}),
				});
				const pending = service.evaluateDeletion({
					accountId: ACCOUNT,
					targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
					screen: screen(),
				});
				await vi.advanceTimersByTimeAsync(PROTECTION_EVALUATION_TIMEOUT_MS);
				expect(await pending).toMatchObject({ status: 'TIMEOUT' });

				rejectLater(new Error('read failed'));
				await vi.advanceTimersByTimeAsync(0);
				expect(
					eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion).map((log) => log.result),
				).toEqual(['TIMEOUT', 'FAILURE']);
			});
		});

		it('保護対象の読み込みに失敗したら記録してから reject する', async () => {
			const failure = new Error('read failed');
			const { service, sink } = setup({ listByAccount: () => Promise.reject(failure) });
			await expect(
				service.evaluateDeletion({
					accountId: ACCOUNT,
					targets: [{ accountId: ACCOUNT, resourceId: 'file-1', resourceType: 'file' }],
					screen: screen(),
				}),
			).rejects.toBe(failure);
			expect(eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.evaluateDeletion)).toMatchObject([
				{ level: 'ERROR', result: 'FAILURE', errorCode: 'PROTECTION_UNKNOWN' },
			]);
		});
	});

	describe('checkAncestorRecords', () => {
		it('記録との相違を返し、相違を記録する（要件 10.3）', async () => {
			const { service, sink } = setup({
				listByAccount: () => Promise.resolve([fileRule({ ancestorIds: ['other', 'root'] })]),
			});
			const result = await service.checkAncestorRecords({
				accountId: ACCOUNT,
				screen: screen({ currentFolderId: 'child', breadcrumbIds: ['parent', 'root'] }),
				listedResourceIds: ['protected-file'],
			});
			expect(result).toMatchObject({
				status: 'CHECKED',
				discrepancies: [{ kind: 'MISMATCH', action: 'RECONFIRM' }],
			});
			expect(eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.checkAncestorRecords)).toMatchObject([
				{
					level: 'WARN',
					result: 'SUCCESS',
					resourceIds: ['protected-file'],
					context: { discrepancyKinds: ['MISMATCH'], discrepancyActions: ['RECONFIRM'] },
				},
			]);
		});

		it('祖先を確認できない画面では照合せずに記録する', async () => {
			const { service, sink } = setup();
			const result = await service.checkAncestorRecords({
				accountId: ACCOUNT,
				screen: screen({ viewType: 'STARRED' }),
				listedResourceIds: [],
			});
			expect(result).toEqual({ status: 'UNOBSERVABLE', reason: 'VIEW_WITHOUT_FOLDER' });
			expect(eventLogs(sink, HIERARCHY_RESOLUTION_EVENTS.checkAncestorRecords)).toMatchObject([
				{ result: 'SKIPPED' },
			]);
		});
	});

	describe('registerFromScreen', () => {
		const input = {
			accountId: ACCOUNT,
			resourceType: 'folder',
			resourceId: 'child',
			protectionMode: 'recursive',
			displayName: 'テストフォルダ',
			verificationStatus: 'verified',
		} as const;

		it('画面から得た祖先チェーンを記録して登録する', async () => {
			const { service, repository } = setup();
			const { ancestorRecord } = await service.registerFromScreen(
				input,
				screen({ currentFolderId: 'child', breadcrumbIds: ['parent', 'root'] }),
			);
			expect(repository.register).toHaveBeenCalledWith(
				{ ...input, ancestors: { ancestorIds: ['parent', 'root'], complete: true } },
				undefined,
			);
			expect(ancestorRecord.ancestorsComplete).toBe(true);
		});

		it('画面から祖先を取得できない場合は未記録として登録し、理由を返す', async () => {
			const { service, repository } = setup();
			const { ancestorRecord } = await service.registerFromScreen(
				input,
				screen({ viewType: 'SEARCH', currentFolderId: null }),
			);
			expect(repository.register).toHaveBeenCalledWith(input, undefined);
			expect(ancestorRecord).toEqual({
				ancestorIds: [],
				ancestorsComplete: false,
				unobservableReason: 'VIEW_WITHOUT_FOLDER',
			});
		});
	});
});
