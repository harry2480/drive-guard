import { z } from 'zod';
import type { AccountManager } from '@/src/accounts/account-manager';
import type { ErrorCode } from '@/src/errors/error-codes';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import { createRootTraceContext, type GenerateId } from '@/src/logging/trace-context';
import type { ScreenContext } from '@/src/messaging/message-contract';
import {
	type SelectedResource,
	SelectionReadResponseSchema,
} from '@/src/messaging/selection-read-contract';
import type { HierarchyResolutionService } from '@/src/operations/hierarchy-resolution-service';
import type { SettingsChangeGate } from '@/src/operations/settings-change-gate';
import { buildAncestorRecord } from '@/src/protection/resolve-hierarchy';
import { TargetResourceTypeSchema } from '@/src/protection/evaluate-protection';
import { IdentifierSchema } from '@/src/schemas/common';
import { ProtectionModeSchema, ResourceTypeSchema } from '@/src/schemas/enums';
import type { ProtectedResourceRepository } from '@/src/storage/protected-resource-repository';

/**
 * Google Drive で選択中のリソースの登録（要件 FR-002、10.3）。Service Worker で動作する。
 *
 * 1. load: 対象タブの Content Script から選択・画面の位置・アカウントを読み取り、利用者に確認させる内容を返す
 * 2. register: 1 で読み取った内容（スナップショット）を使って登録する。画面から受け取るのは
 *    どのリソースをどの保護方式で登録するかだけで、表示名・祖先・アカウントはスナップショットの値を使う
 *
 * - 種別を画面から確認できないリソースは、利用者がファイルかフォルダかを選んだ場合だけ登録する。
 *   フォルダをファイルとして登録すると配下が保護されないため、推定値では登録しない
 * - ショートカットは参照先と別個のリソースのため登録しない（要件 5.7）
 * - アカウントを特定できない場合は登録しない（FR-021）
 */

export const SELECTION_REGISTRATION_EVENTS = {
	read: 'protected_resource.read_selection',
	rejected: 'protected_resource.selection_rejected',
} as const;

/** 祖先フォルダの取得状況。PARTIAL は一部だけ、NONE は画面から取得できなかった場合 */
const ANCESTOR_COVERAGES = ['COMPLETE', 'PARTIAL', 'NONE'] as const;
const AncestorCoverageSchema = z.enum(ANCESTOR_COVERAGES);
export type AncestorCoverage = z.infer<typeof AncestorCoverageSchema>;

export const SELECTION_UNAVAILABLE_REASONS = [
	/** Drive のタブでない、または拡張機能の導入前から開いていて読み取れない */
	'UNREACHABLE',
	'NO_TARGETS',
	'INVALID_TARGET',
	'ACCOUNT_UNRESOLVED',
] as const;

/** 利用者に確認させる選択内容 */
export const SelectionViewSchema = z.discriminatedUnion('status', [
	z.strictObject({
		status: z.literal('READY'),
		accountEmail: z.string(),
		resources: z.array(
			z.strictObject({
				resourceId: IdentifierSchema,
				resourceType: TargetResourceTypeSchema,
				typeConfirmed: z.boolean(),
				name: z.string(),
				alreadyRegistered: z.boolean(),
				ancestors: AncestorCoverageSchema,
			}),
		),
	}),
	z.strictObject({
		status: z.literal('UNAVAILABLE'),
		reason: z.enum(SELECTION_UNAVAILABLE_REASONS),
	}),
]);
export type SelectionView = z.infer<typeof SelectionViewSchema>;
export type SelectionViewResource = Extract<
	SelectionView,
	{ status: 'READY' }
>['resources'][number];

/** 利用者が選んだ登録内容 */
export const SelectionChoiceSchema = z.strictObject({
	resourceId: IdentifierSchema,
	resourceType: ResourceTypeSchema,
	protectionMode: ProtectionModeSchema,
});
export type SelectionChoice = z.infer<typeof SelectionChoiceSchema>;

export const SelectionRegistrationResultSchema = z.strictObject({
	resourceId: IdentifierSchema,
	status: z.enum(['REGISTERED', 'DUPLICATE', 'FAILED']),
});
export type SelectionRegistrationResult = z.infer<typeof SelectionRegistrationResultSchema>;

/** 読み取った時点の選択内容。登録はこの内容に対してだけ行う */
export type SelectionSnapshot = {
	readonly accountId: string;
	readonly screen: ScreenContext;
	readonly resources: readonly SelectedResource[];
	/** 読み取り時点で登録済みだったリソース ID */
	readonly registeredIds: ReadonlySet<string>;
};

export type SelectionRegistrationService = {
	load(
		tabId: number,
	): Promise<{ readonly view: SelectionView; readonly snapshot: SelectionSnapshot | null }>;
	/** 1件の失敗で残りを止めず、リソースごとの結果を返す */
	register(
		snapshot: SelectionSnapshot,
		choices: readonly SelectionChoice[],
	): Promise<SelectionRegistrationResult[]>;
};

export type SelectionRegistrationDependencies = {
	/** タブの Content Script に読み取りを依頼する。応答がない場合は reject する */
	readonly requestSelection: (tabId: number) => Promise<unknown>;
	readonly accountManager: Pick<AccountManager, 'identify'>;
	readonly repository: Pick<ProtectedResourceRepository, 'listByAccount'>;
	readonly hierarchy: Pick<HierarchyResolutionService, 'registerFromScreen'>;
	readonly gate: SettingsChangeGate;
	/** Service Worker の起動準備。終わるまで処理を待つ */
	readonly ready: Promise<unknown>;
	readonly logger: Logger;
	readonly generateId: GenerateId;
};

const coverageOf = (screen: ScreenContext, resourceId: string): AncestorCoverage => {
	const record = buildAncestorRecord(screen, resourceId);
	if (record.unobservableReason !== null) return 'NONE';
	return record.ancestorsComplete ? 'COMPLETE' : 'PARTIAL';
};

/** 利用者の選択が、読み取った内容と矛盾しないか */
const isAllowedChoice = (resource: SelectedResource, choice: SelectionChoice): boolean => {
	if (resource.resourceType === 'shortcut') return false;
	return resource.typeConfirmed
		? choice.resourceType === resource.resourceType
		: choice.resourceType !== 'drive';
};

export const createSelectionRegistrationService = (
	deps: SelectionRegistrationDependencies,
): SelectionRegistrationService => {
	const { accountManager, repository, hierarchy, gate, logger, generateId } = deps;

	const load: SelectionRegistrationService['load'] = async (tabId) => {
		await deps.ready;
		const trace = createRootTraceContext(generateId);
		const unavailable = async (
			reason: (typeof SELECTION_UNAVAILABLE_REASONS)[number],
			errorCode: ErrorCode,
			error?: unknown,
		) => {
			await logger.log({
				level: 'WARN',
				category: 'CONFIG',
				event: SELECTION_REGISTRATION_EVENTS.read,
				message: '選択中のリソースを読み取れませんでした',
				result: 'FAILURE',
				errorCode,
				...(error === undefined ? {} : { error }),
				context: { tabId, reason },
				trace,
			});
			return { view: { status: 'UNAVAILABLE', reason } as const, snapshot: null };
		};

		let response: unknown;
		try {
			response = await deps.requestSelection(tabId);
		} catch (error) {
			return unavailable('UNREACHABLE', 'RESOURCE_UNRESOLVED', error);
		}
		const parsed = SelectionReadResponseSchema.safeParse(response);
		// 応答する受信側がない場合、undefined が返ることがある
		if (!parsed.success) {
			return unavailable(
				response === undefined ? 'UNREACHABLE' : 'INVALID_TARGET',
				'RESOURCE_UNRESOLVED',
			);
		}
		if (parsed.data.status === 'UNAVAILABLE') {
			return unavailable(parsed.data.reason, 'RESOURCE_UNRESOLVED');
		}
		const { resources, screen, account: observation } = parsed.data;

		const resolution = await accountManager.identify(tabId, observation, trace);
		if (resolution.status === 'unresolved') {
			return unavailable('ACCOUNT_UNRESOLVED', 'ACCOUNT_UNRESOLVED');
		}
		const { account } = resolution;
		const rules = await repository.listByAccount(account.id, trace);
		const registeredIds = new Set(rules.map((rule) => rule.resourceId));
		await logger.log({
			level: 'INFO',
			category: 'CONFIG',
			event: SELECTION_REGISTRATION_EVENTS.read,
			message: '選択中のリソースを読み取りました',
			result: 'SUCCESS',
			accountId: account.id,
			resourceIds: resources.map((resource) => resource.resourceId),
			context: { viewType: screen.viewType, count: resources.length },
			trace,
		});
		return {
			view: {
				status: 'READY',
				accountEmail: account.email,
				resources: resources.map((resource) => ({
					...resource,
					alreadyRegistered: registeredIds.has(resource.resourceId),
					ancestors: coverageOf(screen, resource.resourceId),
				})),
			},
			snapshot: { accountId: account.id, screen, resources, registeredIds },
		};
	};

	const register: SelectionRegistrationService['register'] = async (snapshot, choices) => {
		await deps.ready;
		const { accountId, screen } = snapshot;
		const trace = createRootTraceContext(generateId);
		const results: SelectionRegistrationResult[] = [];
		// 保護ルールのリビジョンを順に進めるため、1件ずつ登録する
		for (const choice of choices) {
			const { resourceId } = choice;
			const resource = snapshot.resources.find((item) => item.resourceId === resourceId);
			if (resource === undefined || !isAllowedChoice(resource, choice)) {
				await logger.log({
					level: 'WARN',
					category: 'CONFIG',
					event: SELECTION_REGISTRATION_EVENTS.rejected,
					message: '読み取った選択内容と一致しない登録を拒否しました',
					result: 'BLOCKED',
					errorCode: 'RESOURCE_UNRESOLVED',
					accountId,
					resourceIds: [resourceId],
					trace,
				});
				results.push({ resourceId, status: 'FAILED' });
				continue;
			}
			if (snapshot.registeredIds.has(resourceId)) {
				results.push({ resourceId, status: 'DUPLICATE' });
				continue;
			}
			try {
				const outcome = await gate.apply(
					{ kind: 'ADD_PROTECTED_RESOURCE', accountId, resourceId },
					null,
					(spanTrace) =>
						hierarchy.registerFromScreen(
							{ ...choice, accountId, displayName: resource.name, verificationStatus: 'verified' },
							screen,
							spanTrace,
						),
					trace,
				);
				const status =
					outcome.status !== 'applied'
						? 'FAILED'
						: outcome.value.result.status === 'registered'
							? 'REGISTERED'
							: 'DUPLICATE';
				results.push({ resourceId, status });
			} catch (error) {
				await logger.log({
					level: 'ERROR',
					category: 'CONFIG',
					event: SELECTION_REGISTRATION_EVENTS.rejected,
					message: '選択中のリソースを登録できませんでした',
					result: 'FAILURE',
					error,
					errorCode: normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' }).code,
					accountId,
					resourceIds: [resourceId],
					trace,
				});
				results.push({ resourceId, status: 'FAILED' });
			}
		}
		return results;
	};

	return { load, register };
};
