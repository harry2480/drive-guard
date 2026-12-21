import { AppError } from '@/src/errors/app-error';
import type { LogContext } from '@/src/logging/log-context';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { ProtectionMode, ResourceType, VerificationStatus } from '@/src/schemas/enums';
import {
	type ProtectedResource,
	type ProtectedResourceKeyInput,
	ProtectedResourceSchema,
} from '@/src/schemas/protected-resource';
import type { DataStore } from '@/src/storage/data-store';
import type { SettingsStore } from '@/src/storage/settings-store';

/**
 * 保護対象リポジトリ（要件 5.3〜5.5、FR-002、12.2、12.10、AC-014）。
 *
 * - 保護対象は accountId・resourceType・resourceId の組み合わせで一意に登録し、重複登録を拒否する。
 * - 保護設定（登録・保護モードの変更・解除）を変更するたびに、保護ルールのリビジョンを進める。
 *   リビジョンは保護対象を書き込む前に進める。書き込みが失敗してもリビジョンが進むだけで
 *   （発行済みの認証許可が失効する安全側の結果になる）、変更が反映されたのにリビジョンが
 *   進まない状態は作らない。
 * - 確認状態（verified／unavailable／unknown）の更新は保護範囲を変えないため、リビジョンを進めない。
 *   アクセスできなくなった保護対象も自動では削除しない（要件 5.5、AC-014）。
 * - 追加・変更・解除の開始と結果は共通 Logger に記録する。表示名は記録しない。
 */

/** 保護対象リポジトリのログイベント名 */
export const PROTECTED_RESOURCE_EVENTS = {
	register: 'protected_resource.register',
	updateMode: 'protected_resource.update_mode',
	updateVerification: 'protected_resource.update_verification',
	remove: 'protected_resource.remove',
} as const;
type ProtectedResourceEvent =
	(typeof PROTECTED_RESOURCE_EVENTS)[keyof typeof PROTECTED_RESOURCE_EVENTS];

/** 一意キーの複合インデックス名（data-database の定義と一致させる） */
const UNIQUE_KEY_INDEX = '[accountId+resourceType+resourceId]';

export type RegisterProtectedResourceInput = {
	readonly accountId: string;
	readonly resourceType: ResourceType;
	readonly resourceId: string;
	readonly protectionMode: ProtectionMode;
	readonly displayName: string;
	/**
	 * 登録時の確認状態。画面で確認できたリソースは verified、URL 入力など画面で確認できない
	 * リソースは unknown で登録する（FR-002）
	 */
	readonly verificationStatus: VerificationStatus;
	/**
	 * 登録時に画面から取得した祖先チェーン（要件 10.3）。直近の親から順に並べ、ルートまで取得できたかを添える。
	 * 画面から取得できない場合は省略し、未記録（空・不完全・記録日時なし）として保存する
	 */
	readonly ancestors?: {
		readonly ancestorIds: readonly string[];
		readonly complete: boolean;
	};
};

export type RegisterProtectedResourceResult =
	| {
			readonly status: 'registered';
			readonly resource: ProtectedResource;
			readonly revision: number;
	  }
	/** 同じアカウント・種別・リソースIDの保護対象が既にある */
	| { readonly status: 'duplicate'; readonly existing: ProtectedResource };

export type UpdateProtectedResourceResult =
	| { readonly status: 'updated'; readonly resource: ProtectedResource; readonly revision: number }
	| { readonly status: 'not_found' };

export type UpdateVerificationResult =
	| { readonly status: 'updated'; readonly resource: ProtectedResource }
	| { readonly status: 'not_found' };

export type RemoveProtectedResourceResult =
	| { readonly status: 'removed'; readonly resource: ProtectedResource; readonly revision: number }
	| { readonly status: 'not_found' };

export type ProtectedResourceRepository = {
	/**
	 * 保護対象を登録する。同じ一意キーの保護対象がある場合は登録せず `duplicate` を返す。
	 * 入力が不正な場合（種別と保護モードの不整合、空の識別子等）は保存せずに reject する
	 */
	register(
		input: RegisterProtectedResourceInput,
		trace?: TraceContext | null,
	): Promise<RegisterProtectedResourceResult>;
	/** 保護モード（self／recursive）を変更する。保護を弱める変更の認証は呼び出し側で行う（#47） */
	updateProtectionMode(
		id: string,
		protectionMode: ProtectionMode,
		trace?: TraceContext | null,
	): Promise<UpdateProtectedResourceResult>;
	/**
	 * 確認状態を更新する。verified の場合は最終確認日時（lastVerifiedAt）を現在時刻にする。
	 * unavailable／unknown の場合は最後に確認できた日時を残す。保護対象は削除しない（AC-014）
	 */
	updateVerification(
		id: string,
		verificationStatus: VerificationStatus,
		trace?: TraceContext | null,
	): Promise<UpdateVerificationResult>;
	/** 保護対象を解除する。解除時の追加認証は呼び出し側で行う（#47） */
	remove(id: string, trace?: TraceContext | null): Promise<RemoveProtectedResourceResult>;
	get(id: string, trace?: TraceContext | null): Promise<ProtectedResource | undefined>;
	/** 一意キーで保護対象を探す */
	findByKey(
		key: ProtectedResourceKeyInput,
		trace?: TraceContext | null,
	): Promise<ProtectedResource | undefined>;
	listByAccount(accountId: string, trace?: TraceContext | null): Promise<ProtectedResource[]>;
};

export type ProtectedResourceRepositoryDependencies = {
	readonly dataStore: DataStore;
	readonly settingsStore: SettingsStore;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** UUID 生成関数。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
};

type ChangeLog = {
	readonly event: ProtectedResourceEvent;
	readonly message: string;
	readonly accountId: string;
	readonly resourceId: string;
	readonly context: LogContext;
	readonly trace: TraceContext | null | undefined;
};

type ChangeOutcome<T> = {
	readonly value: T;
	/** 変更しなかった場合の記録内容。指定がなければ成功として記録する */
	readonly notApplied?: { readonly message: string; readonly kind: 'duplicate' | 'not_found' };
	readonly context?: LogContext;
};

const NOT_FOUND_MESSAGE = '対象の保護対象が見つかりません';

/**
 * 保存する保護対象を検証する。種別と保護モードの不整合や空の識別子を、リビジョンを進める前に拒否する。
 * 値は機密情報を含みうるため、エラーには不正なフィールド名だけを残す
 */
const assertValidResource = (candidate: ProtectedResource): ProtectedResource => {
	const parsed = ProtectedResourceSchema.safeParse(candidate);
	if (!parsed.success) {
		const issuePaths = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
		throw new AppError(
			'STORAGE_WRITE_FAILED',
			`Invalid protected resource: ${issuePaths.join(', ')}`,
		);
	}
	return parsed.data;
};

const toKeyValue = (key: ProtectedResourceKeyInput) => [
	key.accountId,
	key.resourceType,
	key.resourceId,
];

export const createProtectedResourceRepository = (
	deps: ProtectedResourceRepositoryDependencies,
): ProtectedResourceRepository => {
	const { dataStore, settingsStore, logger, now, generateId } = deps;
	const timestamp = () => new Date(now()).toISOString();

	/** 変更処理を Span で囲み、開始・結果・失敗理由を記録する。失敗は記録してから reject する */
	const recordChange = async <T>(
		log: ChangeLog,
		task: (trace: TraceContext) => Promise<ChangeOutcome<T>>,
	): Promise<T> => {
		const span = await logger.startSpan({
			level: 'INFO',
			category: 'CONFIG',
			event: log.event,
			message: `${log.message}を開始しました`,
			accountId: log.accountId,
			resourceIds: [log.resourceId],
			context: log.context,
			parent: log.trace,
		});
		let outcome: ChangeOutcome<T>;
		try {
			outcome = await task(span.context);
		} catch (error) {
			await span.end({
				level: 'ERROR',
				result: 'FAILURE',
				message: `${log.message}に失敗しました`,
				error,
				errorCode: 'STORAGE_WRITE_FAILED',
				context: log.context,
			});
			throw error;
		}
		const context = { ...log.context, ...outcome.context };
		const { notApplied } = outcome;
		if (notApplied === undefined) {
			await span.end({
				level: 'INFO',
				result: 'SUCCESS',
				message: `${log.message}に成功しました`,
				context,
			});
		} else if (notApplied.kind === 'duplicate') {
			await span.end({ level: 'WARN', result: 'SKIPPED', message: notApplied.message, context });
		} else {
			await span.end({
				level: 'WARN',
				result: 'FAILURE',
				message: notApplied.message,
				errorCode: 'RESOURCE_NOT_FOUND',
				context,
			});
		}
		return outcome.value;
	};

	/** 対象が見つからない場合は変更せず、その結果を1件のログに記録する */
	const logNotFound = async (
		event: ProtectedResourceEvent,
		id: string,
		trace: TraceContext | null | undefined,
	) => {
		await logger.log({
			level: 'WARN',
			category: 'CONFIG',
			event,
			message: NOT_FOUND_MESSAGE,
			result: 'FAILURE',
			errorCode: 'RESOURCE_NOT_FOUND',
			context: { protectedResourceId: id },
			trace,
		});
	};

	const findByKey: ProtectedResourceRepository['findByKey'] = async (key, trace) =>
		(await dataStore.getByIndex('protectedResources', UNIQUE_KEY_INDEX, toKeyValue(key), trace))[0];

	const register: ProtectedResourceRepository['register'] = async (input, trace) => {
		const createdAt = timestamp();
		let candidate: ProtectedResource;
		try {
			candidate = assertValidResource({
				id: generateId(),
				accountId: input.accountId,
				resourceId: input.resourceId,
				resourceType: input.resourceType,
				protectionMode: input.protectionMode,
				displayName: input.displayName,
				createdAt,
				updatedAt: createdAt,
				lastVerifiedAt: input.verificationStatus === 'verified' ? createdAt : null,
				verificationStatus: input.verificationStatus,
				// 祖先チェーンを取得できなかった場合は不完全として扱う（要件 10.3）
				ancestorIds: input.ancestors === undefined ? [] : [...input.ancestors.ancestorIds],
				ancestorsComplete: input.ancestors?.complete ?? false,
				ancestorsRecordedAt: input.ancestors === undefined ? null : createdAt,
			});
		} catch (error) {
			// 不正な入力は Span を開始せず（識別子が空の場合は開始ログ自体を作れないため）、失敗だけを記録する
			await logger.log({
				level: 'ERROR',
				category: 'CONFIG',
				event: PROTECTED_RESOURCE_EVENTS.register,
				message: '不正な保護対象の登録を拒否しました',
				result: 'FAILURE',
				error,
				trace,
			});
			throw error;
		}
		const duplicate = {
			message: '重複する保護対象の登録を拒否しました',
			kind: 'duplicate',
		} as const;
		return recordChange(
			{
				event: PROTECTED_RESOURCE_EVENTS.register,
				message: '保護対象の登録',
				accountId: candidate.accountId,
				resourceId: candidate.resourceId,
				context: {
					resourceType: candidate.resourceType,
					protectionMode: candidate.protectionMode,
					verificationStatus: candidate.verificationStatus,
					ancestorCount: candidate.ancestorIds.length,
					ancestorsComplete: candidate.ancestorsComplete,
				},
				trace,
			},
			async (spanTrace): Promise<ChangeOutcome<RegisterProtectedResourceResult>> => {
				// リビジョンを不要に進めないよう、先に重複を確認する
				const existing = await findByKey(candidate, spanTrace);
				if (existing !== undefined) {
					return { value: { status: 'duplicate', existing }, notApplied: duplicate };
				}
				const revision = await settingsStore.incrementProtectionRevision(spanTrace);
				// 確認と追加を1つのトランザクションで行い、並行した登録でも重複させない
				const result = await dataStore.transaction(
					['protectedResources'],
					async (tables): Promise<RegisterProtectedResourceResult> => {
						const raced = (
							await tables.protectedResources.getByIndex(UNIQUE_KEY_INDEX, toKeyValue(candidate))
						)[0];
						if (raced !== undefined) {
							return { status: 'duplicate', existing: raced };
						}
						await tables.protectedResources.put(candidate);
						return { status: 'registered', resource: candidate, revision };
					},
					spanTrace,
				);
				return {
					value: result,
					context: { revision, protectedResourceId: candidate.id },
					...(result.status === 'duplicate' ? { notApplied: duplicate } : {}),
				};
			},
		);
	};

	const updateProtectionMode: ProtectedResourceRepository['updateProtectionMode'] = async (
		id,
		protectionMode,
		trace,
	) => {
		const current = await dataStore.get('protectedResources', id, trace);
		if (current === undefined) {
			await logNotFound(PROTECTED_RESOURCE_EVENTS.updateMode, id, trace);
			return { status: 'not_found' };
		}
		return recordChange(
			{
				event: PROTECTED_RESOURCE_EVENTS.updateMode,
				message: '保護モードの変更',
				accountId: current.accountId,
				resourceId: current.resourceId,
				context: {
					protectedResourceId: id,
					previousProtectionMode: current.protectionMode,
					protectionMode,
				},
				trace,
			},
			async (spanTrace): Promise<ChangeOutcome<UpdateProtectedResourceResult>> => {
				// 種別と合わない保護モードはリビジョンを進める前に拒否する
				assertValidResource({ ...current, protectionMode });
				const revision = await settingsStore.incrementProtectionRevision(spanTrace);
				const resource = await dataStore.transaction(
					['protectedResources'],
					async (tables) => {
						const latest = await tables.protectedResources.get(id);
						if (latest === undefined) {
							return undefined;
						}
						const updated = { ...latest, protectionMode, updatedAt: timestamp() };
						await tables.protectedResources.put(updated);
						return updated;
					},
					spanTrace,
				);
				if (resource === undefined) {
					return {
						value: { status: 'not_found' },
						notApplied: { message: NOT_FOUND_MESSAGE, kind: 'not_found' },
						context: { revision },
					};
				}
				return { value: { status: 'updated', resource, revision }, context: { revision } };
			},
		);
	};

	const updateVerification: ProtectedResourceRepository['updateVerification'] = async (
		id,
		verificationStatus,
		trace,
	) => {
		const current = await dataStore.get('protectedResources', id, trace);
		if (current === undefined) {
			await logNotFound(PROTECTED_RESOURCE_EVENTS.updateVerification, id, trace);
			return { status: 'not_found' };
		}
		return recordChange(
			{
				event: PROTECTED_RESOURCE_EVENTS.updateVerification,
				message: '保護対象の確認状態の更新',
				accountId: current.accountId,
				resourceId: current.resourceId,
				context: {
					protectedResourceId: id,
					previousVerificationStatus: current.verificationStatus,
					verificationStatus,
				},
				trace,
			},
			async (spanTrace): Promise<ChangeOutcome<UpdateVerificationResult>> => {
				const resource = await dataStore.transaction(
					['protectedResources'],
					async (tables) => {
						const latest = await tables.protectedResources.get(id);
						if (latest === undefined) {
							return undefined;
						}
						const updatedAt = timestamp();
						const updated: ProtectedResource = {
							...latest,
							verificationStatus,
							lastVerifiedAt: verificationStatus === 'verified' ? updatedAt : latest.lastVerifiedAt,
							updatedAt,
						};
						await tables.protectedResources.put(updated);
						return updated;
					},
					spanTrace,
				);
				if (resource === undefined) {
					return {
						value: { status: 'not_found' },
						notApplied: { message: NOT_FOUND_MESSAGE, kind: 'not_found' },
					};
				}
				return { value: { status: 'updated', resource } };
			},
		);
	};

	const remove: ProtectedResourceRepository['remove'] = async (id, trace) => {
		const current = await dataStore.get('protectedResources', id, trace);
		if (current === undefined) {
			await logNotFound(PROTECTED_RESOURCE_EVENTS.remove, id, trace);
			return { status: 'not_found' };
		}
		return recordChange(
			{
				event: PROTECTED_RESOURCE_EVENTS.remove,
				message: '保護対象の解除',
				accountId: current.accountId,
				resourceId: current.resourceId,
				context: {
					protectedResourceId: id,
					resourceType: current.resourceType,
					protectionMode: current.protectionMode,
				},
				trace,
			},
			async (spanTrace): Promise<ChangeOutcome<RemoveProtectedResourceResult>> => {
				const revision = await settingsStore.incrementProtectionRevision(spanTrace);
				const removed = await dataStore.transaction(
					['protectedResources'],
					async (tables) => {
						const latest = await tables.protectedResources.get(id);
						if (latest !== undefined) {
							await tables.protectedResources.delete(id);
						}
						return latest;
					},
					spanTrace,
				);
				if (removed === undefined) {
					return {
						value: { status: 'not_found' },
						notApplied: { message: NOT_FOUND_MESSAGE, kind: 'not_found' },
						context: { revision },
					};
				}
				return { value: { status: 'removed', resource: removed, revision }, context: { revision } };
			},
		);
	};

	return {
		register,
		updateProtectionMode,
		updateVerification,
		remove,
		get: (id, trace) => dataStore.get('protectedResources', id, trace),
		findByKey,
		listByAccount: (accountId, trace) =>
			dataStore.getByIndex('protectedResources', 'accountId', accountId, trace),
	};
};
