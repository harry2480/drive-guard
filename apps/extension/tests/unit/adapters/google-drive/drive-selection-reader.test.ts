// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	readSelection,
	startSelectionReader,
} from '@/src/adapters/google-drive/drive-selection-reader';
import {
	SELECTION_READ_REQUEST,
	SelectionReadResponseSchema,
} from '@/src/messaging/selection-read-contract';
import {
	CURRENT_FOLDER_ID,
	FILE_ID,
	FOLDER_ID,
	FOLDER_URL,
	folderPage,
	itemGrid,
	PARENT_ID,
	render,
	ROOT_ID,
	SHORTCUT_ID,
	USER_EMAIL,
} from './drive-dom-fixtures';

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('readSelection', () => {
	it('選択中のリソース・祖先フォルダ・アカウントを読み取り、契約に合う応答を返す', () => {
		render(folderPage());

		const response = readSelection(document, FOLDER_URL);
		expect(SelectionReadResponseSchema.parse(response)).toEqual({
			status: 'SELECTED',
			resources: [
				{ resourceId: FILE_ID, resourceType: 'file', name: '報告書', typeConfirmed: true },
				{ resourceId: FOLDER_ID, resourceType: 'folder', name: '資料', typeConfirmed: true },
				{ resourceId: SHORTCUT_ID, resourceType: 'shortcut', name: 'リンク', typeConfirmed: true },
			],
			screen: {
				viewType: 'FOLDER',
				currentFolderId: CURRENT_FOLDER_ID,
				breadcrumbIds: [PARENT_ID, ROOT_ID],
				breadcrumbComplete: true,
			},
			account: expect.objectContaining({ email: USER_EMAIL }),
		});
	});

	it('種別の文言が未知の場合は、種別を確認できていないことを示す', () => {
		render(itemGrid().replaceAll('資料 フォルダ', '資料 未知の種別'));

		const response = readSelection(document, FOLDER_URL);
		expect(response).toMatchObject({
			resources: [{}, { resourceId: FOLDER_ID, typeConfirmed: false }, {}],
		});
	});

	it('共有ドライブの一覧で選択した行は共有ドライブとして読み取る', () => {
		render(itemGrid());

		const response = readSelection(document, 'https://drive.google.com/drive/u/0/shared-drives');
		expect(
			response.status === 'SELECTED' &&
				response.resources.every((item) => item.resourceType === 'drive' && item.typeConfirmed),
		).toBe(true);
	});

	it('選択がない場合は理由を返す', () => {
		render(folderPage({ selected: false }));

		expect(readSelection(document, FOLDER_URL)).toEqual({
			status: 'UNAVAILABLE',
			reason: 'NO_TARGETS',
		});
	});
});

describe('startSelectionReader', () => {
	const start = () => {
		type Listener = Parameters<
			Parameters<typeof startSelectionReader>[0]['runtime']['onMessage']['addListener']
		>[0];
		const listeners = new Set<Listener>();
		const stop = startSelectionReader({
			window: { document, location: { href: FOLDER_URL } as Location },
			runtime: {
				id: EXTENSION_ID,
				onMessage: {
					addListener: (listener) => listeners.add(listener),
					removeListener: (listener) => listeners.delete(listener),
				},
			},
			onError: vi.fn(),
		});
		const send = (message: unknown, sender: unknown) => {
			const sendResponse = vi.fn();
			for (const listener of listeners) listener(message, sender, sendResponse);
			return sendResponse;
		};
		return { stop, send };
	};

	it('本拡張機能からの読み取り要求にだけ応答する', () => {
		render(folderPage());
		const { send, stop } = start();

		expect(send(SELECTION_READ_REQUEST, { id: EXTENSION_ID })).toHaveBeenCalledWith(
			expect.objectContaining({ status: 'SELECTED' }),
		);
		expect(send(SELECTION_READ_REQUEST, { id: 'other' })).not.toHaveBeenCalled();
		expect(send(SELECTION_READ_REQUEST, undefined)).not.toHaveBeenCalled();
		expect(send({ channel: 'other' }, { id: EXTENSION_ID })).not.toHaveBeenCalled();

		stop();
		expect(send(SELECTION_READ_REQUEST, { id: EXTENSION_ID })).not.toHaveBeenCalled();
	});
});
