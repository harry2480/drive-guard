import {
	type AccountUnresolvedReason,
	resolveAccountObservation,
} from '@/src/accounts/account-observation';
import { AppError } from '@/src/errors/app-error';
import type { Logger } from '@/src/logging/logger';
import type { TraceContext } from '@/src/logging/trace-context';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { DataStore } from '@/src/storage/data-store';

/**
 * Account Manager（要件 FR-021、12.3、AC-028、AC-085）。
 *
 * - 画面から取得したアカウント識別情報（メールアドレス）でアカウントを識別し、`googleAccounts` テーブルに保持する。
 *   恒久的な識別子は拡張機能が発行する UUID とし、Drive の表示上のアカウント番号（`/u/N/`）は使わない。
 * - タブごとに操作中のアカウントを管理する。状態はメモリ上だけに持ち、Service Worker の再起動後は
 *   画面から再識別するまで unresolved とする（Fail Closed）。
 * - アカウントを特定できない場合は ACCOUNT_UNRESOLVED を返す。呼び出し側は削除を許可しない。
 * - タブの操作中アカウントが変わった場合（識別済みから別アカウント・特定不能への変化）は
 *   切り替えイベントを発行する。認証許可の失効に使う（AC-028）。
 */

export const ACCOUNT_EVENTS = {
	identified: 'account.identified',
	unresolved: 'account.unresolved',
	identifyFailed: 'account.identify_failed',
	switched: 'account.switched',
	switchListenerFailed: 'account.switch_listener_failed',
} as const;

/** 特定できなかった理由。画面情報の不備に加え、未識別・保存失敗・保存データの重複を含む */
export type AccountResolutionFailureReason =
	| AccountUnresolvedReason
	/** このタブではまだ識別していない（Service Worker 再起動後を含む） */
	| 'NOT_OBSERVED'
	/** アカウントの保存・読み込みに失敗した */
	| 'STORAGE_FAILED';

export type AccountResolution =
	| { readonly status: 'identified'; readonly account: GoogleAccount }
	| {
			readonly status: 'unresolved';
			/** 削除を許可しない理由として操作制御に返すエラーコード（AC-085） */
			readonly errorCode: 'ACCOUNT_UNRESOLVED';
			readonly reason: AccountResolutionFailureReason;
	  };

/** タブの操作中アカウントが切り替わったことを表すイベント */
export type AccountSwitchEvent = {
	readonly tabId: number;
	/** 切り替え前に識別していたアカウントの ID */
	readonly previousAccountId: string;
	/** 切り替え後のアカウントの ID。特定できなくなった場合は null */
	readonly currentAccountId: string | null;
};

export type AccountSwitchListener = (event: AccountSwitchEvent) => void | Promise<void>;

export type AccountManager = {
	/**
	 * 画面から取得したアカウント識別情報（Drive Adapter が抽出した値）を受け取り、
	 * タブの操作中アカウントを識別する。入力は Zod で検証する。
	 * 保存に失敗した場合はタブを unresolved にしてから reject する。
	 */
	identify(
		tabId: number,
		observation: unknown,
		trace?: TraceContext | null,
	): Promise<AccountResolution>;
	/** タブの操作中アカウントを返す。特定できない場合は ACCOUNT_UNRESOLVED を返す */
	getCurrentAccount(tabId: number): AccountResolution;
	/** 保持している全アカウントを返す */
	listAccounts(trace?: TraceContext | null): Promise<GoogleAccount[]>;
	/** アカウント切り替えイベントを購読する。戻り値の関数で購読を解除する */
	onAccountSwitched(listener: AccountSwitchListener): () => void;
	/** 閉じたタブの状態を破棄する */
	clearTab(tabId: number): void;
};

export type AccountManagerDependencies = {
	readonly dataStore: DataStore;
	readonly logger: Logger;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** アカウント ID の生成。本番では `() => crypto.randomUUID()` */
	readonly generateId: () => string;
};

type TabState =
	| { readonly status: 'identified'; readonly account: GoogleAccount }
	| { readonly status: 'unresolved'; readonly reason: AccountResolutionFailureReason };

const unresolved = (reason: AccountResolutionFailureReason): AccountResolution => ({
	status: 'unresolved',
	errorCode: 'ACCOUNT_UNRESOLVED',
	reason,
});

export const createAccountManager = ({
	dataStore,
	logger,
	now,
	generateId,
}: AccountManagerDependencies): AccountManager => {
	const tabs = new Map<number, TabState>();
	const listeners = new Set<AccountSwitchListener>();

	const emitSwitch = async (event: AccountSwitchEvent, trace: TraceContext | null | undefined) => {
		await logger.log({
			level: 'INFO',
			category: 'SECURITY',
			event: ACCOUNT_EVENTS.switched,
			message: '操作中のアカウントが切り替わりました',
			result: 'SUCCESS',
			trace,
			accountId: event.currentAccountId,
			context: {
				tabId: event.tabId,
				previousAccountId: event.previousAccountId,
				currentAccountId: event.currentAccountId,
			},
		});
		const results = await Promise.allSettled(
			[...listeners].map(async (listener) => listener(event)),
		);
		const failures = results.filter(
			(result): result is PromiseRejectedResult => result.status === 'rejected',
		);
		for (const failure of failures) {
			await logger.log({
				level: 'ERROR',
				category: 'SECURITY',
				event: ACCOUNT_EVENTS.switchListenerFailed,
				message: 'アカウント切り替えの通知処理に失敗しました',
				result: 'FAILURE',
				trace,
				accountId: event.currentAccountId,
				error: failure.reason,
				context: { tabId: event.tabId },
			});
		}
		const [first] = failures;
		if (first !== undefined) {
			// 認証許可の失効などに失敗した可能性があるため、呼び出し側に失敗を伝える
			throw new AppError('UNKNOWN_ERROR', 'Account switch listener failed', {
				cause: first.reason,
			});
		}
	};

	/**
	 * タブの状態を同期的に更新する。識別済みのアカウントから変化した場合は、発行すべき切り替えイベントを返す。
	 * 状態の更新とイベントの発行を分け、ログ記録などの await 中に古い状態が読まれないようにする。
	 */
	const setTab = (tabId: number, next: TabState): AccountSwitchEvent | null => {
		const previous = tabs.get(tabId);
		tabs.set(tabId, next);
		const currentAccountId = next.status === 'identified' ? next.account.id : null;
		if (previous?.status !== 'identified' || previous.account.id === currentAccountId) {
			return null;
		}
		return { tabId, previousAccountId: previous.account.id, currentAccountId };
	};

	/** メールアドレスでアカウントを探し、なければ作る。検索と保存を1つのトランザクションで行う */
	const upsertAccount = (
		email: string,
		displayName: string | null,
		trace?: TraceContext | null,
	) => {
		const timestamp = new Date(now()).toISOString();
		const newId = generateId();
		return dataStore.transaction(
			['googleAccounts'],
			async (tables) => {
				const matches = await tables.googleAccounts.getByIndex('email', email);
				if (matches.length > 1) {
					throw new AppError('STORAGE_READ_FAILED', 'Duplicate accounts for the same email');
				}
				const [existing] = matches;
				const account: GoogleAccount =
					existing === undefined
						? {
								id: newId,
								email,
								displayName,
								firstSeenAt: timestamp,
								lastVerifiedAt: timestamp,
								identificationStatus: 'identified',
							}
						: {
								...existing,
								displayName: displayName ?? existing.displayName,
								lastVerifiedAt: timestamp,
								identificationStatus: 'identified',
							};
				await tables.googleAccounts.put(account);
				return { account, created: existing === undefined };
			},
			trace,
		);
	};

	const identify: AccountManager['identify'] = async (tabId, observation, trace) => {
		const resolved = resolveAccountObservation(observation);
		if (resolved.status === 'unresolved') {
			const switched = setTab(tabId, resolved);
			await logger.log({
				level: 'WARN',
				category: 'SECURITY',
				event: ACCOUNT_EVENTS.unresolved,
				message: '操作中のアカウントを特定できませんでした',
				result: 'FAILURE',
				trace,
				errorCode: 'ACCOUNT_UNRESOLVED',
				context: { tabId, reason: resolved.reason },
			});
			if (switched !== null) await emitSwitch(switched, trace);
			return unresolved(resolved.reason);
		}

		let result: Awaited<ReturnType<typeof upsertAccount>>;
		try {
			result = await upsertAccount(resolved.email, resolved.displayName, trace);
		} catch (caught) {
			const switched = setTab(tabId, { status: 'unresolved', reason: 'STORAGE_FAILED' });
			await logger.log({
				level: 'ERROR',
				category: 'SECURITY',
				event: ACCOUNT_EVENTS.identifyFailed,
				message: 'アカウントの識別結果を保存できませんでした',
				result: 'FAILURE',
				trace,
				error: caught,
				errorCode: 'ACCOUNT_UNRESOLVED',
				context: { tabId },
			});
			if (switched !== null) await emitSwitch(switched, trace);
			throw caught;
		}

		const { account, created } = result;
		const switched = setTab(tabId, { status: 'identified', account });
		await logger.log({
			level: 'INFO',
			category: 'SECURITY',
			event: ACCOUNT_EVENTS.identified,
			message: '操作中のアカウントを識別しました',
			result: 'SUCCESS',
			trace,
			accountId: account.id,
			context: { tabId, created },
		});
		if (switched !== null) await emitSwitch(switched, trace);
		return { status: 'identified', account };
	};

	return {
		identify,
		getCurrentAccount: (tabId) => {
			const state = tabs.get(tabId);
			if (state === undefined) return unresolved('NOT_OBSERVED');
			return state.status === 'identified' ? state : unresolved(state.reason);
		},
		listAccounts: (trace) => dataStore.getAll('googleAccounts', trace),
		onAccountSwitched: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		clearTab: (tabId) => {
			tabs.delete(tabId);
		},
	};
};
