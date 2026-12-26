import { z } from 'zod';
import { readAccountObservation } from '@/src/adapters/google-drive/drive-account';
import { readScreenContext } from '@/src/adapters/google-drive/drive-screen-context';
import { readSelectedResources } from '@/src/adapters/google-drive/drive-selection';
import {
	SelectionReadRequestSchema,
	type SelectionReadResponse,
} from '@/src/messaging/selection-read-contract';

/**
 * 選択中のリソースを保護対象として登録するために、画面の情報を Service Worker に返す（要件 FR-002、10.3）。
 * 種別・アカウント・祖先フォルダを、要求を受けた時点の画面からまとめて読み取る。
 */

export const readSelection = (document: Document, href: string): SelectionReadResponse => {
	const screen = readScreenContext(document, href);
	// 共有ドライブの一覧で選択した行は、共有ドライブそのもの
	const selection = readSelectedResources(
		document,
		screen.viewType === 'SHARED_DRIVE' ? 'drive' : null,
	);
	if (!selection.ok) return { status: 'UNAVAILABLE', reason: selection.reason };
	return {
		status: 'SELECTED',
		resources: [...selection.targets],
		screen,
		account: readAccountObservation(document, href),
	};
};

type SelectionReadListener = (
	message: unknown,
	sender: unknown,
	sendResponse: (response: SelectionReadResponse) => void,
) => boolean;

export type SelectionReaderDependencies = {
	readonly window: Pick<Window, 'document' | 'location'>;
	/** `browser.runtime` のうち使う部分 */
	readonly runtime: {
		readonly id: string;
		readonly onMessage: {
			addListener(listener: SelectionReadListener): void;
			removeListener(listener: SelectionReadListener): void;
		};
	};
	/** 画面を読み取れなかった場合の報告先 */
	readonly onError: (error: unknown) => void;
};

const SenderSchema = z.looseObject({ id: z.string() });

/** 読み取り要求の受信を開始する。戻り値の関数で停止する。本拡張機能以外からの要求には応答しない */
export const startSelectionReader = ({
	window,
	runtime,
	onError,
}: SelectionReaderDependencies): (() => void) => {
	const listener: SelectionReadListener = (message, sender, sendResponse) => {
		if (!SelectionReadRequestSchema.safeParse(message).success) return false;
		const from = SenderSchema.safeParse(sender);
		if (!from.success || from.data.id !== runtime.id) return false;
		try {
			sendResponse(readSelection(window.document, window.location.href));
		} catch (error) {
			onError(error);
			sendResponse({ status: 'UNAVAILABLE', reason: 'INVALID_TARGET' });
		}
		return false;
	};
	runtime.onMessage.addListener(listener);
	return () => runtime.onMessage.removeListener(listener);
};
