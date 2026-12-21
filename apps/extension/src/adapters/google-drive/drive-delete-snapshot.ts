import type { AccountObservation } from '@/src/accounts/account-observation';
import { readAccountObservation } from '@/src/adapters/google-drive/drive-account';
import type { DeleteGesture } from '@/src/adapters/google-drive/drive-delete-interceptor';
import { readScreenContext } from '@/src/adapters/google-drive/drive-screen-context';
import {
	readListedTargets,
	readSelectedTargets,
	type TargetCollection,
} from '@/src/adapters/google-drive/drive-selection';
import type { DeleteOperation } from '@/src/adapters/google-drive/drive-ui-labels';
import type { ScreenContext } from '@/src/messaging/message-contract';

/**
 * 遮断した操作について、判定に必要な画面の情報をイベント発生時点で読み取る（要件 10.2）。
 * 非同期処理の間に画面が変わっても、操作した時点の対象・画面・アカウントで判定を依頼する。
 */
export type DeleteSnapshot = {
	readonly operation: DeleteOperation;
	readonly targets: TargetCollection;
	readonly screen: ScreenContext;
	readonly account: AccountObservation;
};

const operationOf = (gesture: DeleteGesture, screen: ScreenContext): DeleteOperation => {
	if (gesture.kind === 'CONTROL') return gesture.operation;
	// ゴミ箱の中での削除キーは完全に削除する操作になる
	return screen.viewType === 'TRASH' ? 'PERMANENT_DELETE' : 'TRASH';
};

const targetsOf = (
	operation: DeleteOperation,
	document: Document,
	screen: ScreenContext,
): TargetCollection => {
	switch (operation) {
		case 'EMPTY_TRASH':
			// ゴミ箱を空にする操作には選択がない。ゴミ箱の画面に表示中の行を対象として送り、
			// Service Worker の記録と判定に回す。一覧は全件とは限らず、Service Worker は判定不能として拒否する。
			// ゴミ箱の画面以外（一覧が読めない）では対象がないため送信せず、遮断だけを行う
			return screen.viewType === 'TRASH'
				? readListedTargets(document)
				: { ok: false, reason: 'NO_TARGETS' };
		case 'DELETE_SHARED_DRIVE':
			// 共有ドライブの一覧で選択した行は共有ドライブそのもの
			return readSelectedTargets(document, 'drive');
		default:
			return readSelectedTargets(document);
	}
};

export const collectDeleteSnapshot = (
	document: Document,
	href: string,
	gesture: DeleteGesture,
): DeleteSnapshot => {
	const screen = readScreenContext(document, href);
	const operation = operationOf(gesture, screen);
	return {
		operation,
		targets: targetsOf(operation, document, screen),
		screen,
		account: readAccountObservation(document, href),
	};
};
