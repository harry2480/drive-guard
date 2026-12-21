import type { AccountManager } from '@/src/accounts/account-manager';
import type { MessageHandler } from '@/src/messaging/message-receiver';

/**
 * Content Script から受け取ったアカウント識別情報で、送信元タブの操作中アカウントを識別するハンドラー（要件 FR-021）。
 *
 * - タブは検証済みの sender から得る。payload にタブを自己申告させない
 * - 応答は拡張機能が発行したアカウント ID。特定できない場合は null を返し、
 *   以降の OPERATION_EVALUATE は操作処理フローで判定不能として拒否される（Fail Closed）
 * - 起動時の準備（データベースを開く等）が終わるまで待つ。準備・保存に失敗した場合は reject し、
 *   受信側が失敗応答を返す
 */
export type AccountIdentifyHandlerDependencies = {
	readonly accountManager: Pick<AccountManager, 'identify'>;
	/** 起動時の準備の完了 */
	readonly ready: Promise<unknown>;
};

export const createAccountIdentifyHandler =
	({
		accountManager,
		ready,
	}: AccountIdentifyHandlerDependencies): MessageHandler<'ACCOUNT_IDENTIFY'> =>
	async ({ message, sender }) => {
		await ready;
		const resolution = await accountManager.identify(sender.tabId, message.payload, message.trace);
		return { accountId: resolution.status === 'identified' ? resolution.account.id : null };
	};
