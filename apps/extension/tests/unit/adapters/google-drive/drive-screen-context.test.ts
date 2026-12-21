// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
	parseDriveLocation,
	readScreenContext,
} from '@/src/adapters/google-drive/drive-screen-context';
import {
	CURRENT_FOLDER_ID,
	completeBreadcrumb,
	FOLDER_URL,
	folderPage,
	incompleteBreadcrumb,
	MY_DRIVE_URL,
	PARENT_ID,
	render,
	ROOT_ID,
} from './drive-dom-fixtures';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('parseDriveLocation', () => {
	it.each([
		[FOLDER_URL, { viewType: 'FOLDER', folderId: CURRENT_FOLDER_ID, accountIndex: 1 }],
		[
			`https://drive.google.com/drive/folders/${CURRENT_FOLDER_ID}?resourcekey=x`,
			{ viewType: 'FOLDER', folderId: CURRENT_FOLDER_ID, accountIndex: null },
		],
		[MY_DRIVE_URL, { viewType: 'MY_DRIVE', folderId: null, accountIndex: 0 }],
		[
			'https://drive.google.com/drive/u/2/recent',
			{ viewType: 'RECENT', folderId: null, accountIndex: 2 },
		],
		[
			'https://drive.google.com/drive/u/0/starred',
			{ viewType: 'STARRED', folderId: null, accountIndex: 0 },
		],
		[
			'https://drive.google.com/drive/u/0/search?q=report',
			{ viewType: 'SEARCH', folderId: null, accountIndex: 0 },
		],
		[
			'https://drive.google.com/drive/u/0/trash',
			{ viewType: 'TRASH', folderId: null, accountIndex: 0 },
		],
		[
			'https://drive.google.com/drive/u/0/shared-with-me',
			{ viewType: 'SHARED_WITH_ME', folderId: null, accountIndex: 0 },
		],
		[
			'https://drive.google.com/drive/u/0/shared-drives',
			{ viewType: 'SHARED_DRIVE', folderId: null, accountIndex: 0 },
		],
		[
			'https://drive.google.com/drive/u/0/home',
			{ viewType: 'OTHER', folderId: null, accountIndex: 0 },
		],
	])('%s の画面種別を読み取る', (href, expected) => {
		expect(parseDriveLocation(href)).toEqual(expected);
	});

	it.each([
		'https://drive.google.com/drive/u/0/folders/',
		'https://drive.google.com/drive/u/0/folders/<script>',
		'https://docs.google.com/drive/u/0/folders/abc',
		'not a url',
	])('判定できない URL（%s）は OTHER とする', (href) => {
		expect(parseDriveLocation(href).viewType).toBe('OTHER');
		expect(parseDriveLocation(href).folderId).toBeNull();
	});
});

describe('readScreenContext', () => {
	it('ルートから表示されたパンくずリストは、直近の親から順に並べて完全とする', () => {
		render(folderPage({ breadcrumb: completeBreadcrumb }));

		expect(readScreenContext(document, FOLDER_URL)).toEqual({
			viewType: 'FOLDER',
			currentFolderId: CURRENT_FOLDER_ID,
			breadcrumbIds: [PARENT_ID, ROOT_ID],
			breadcrumbComplete: true,
		});
	});

	it('上位が「パスを表示」に隠れている場合は不完全とする', () => {
		render(folderPage({ breadcrumb: incompleteBreadcrumb }));

		expect(readScreenContext(document, FOLDER_URL)).toEqual({
			viewType: 'FOLDER',
			currentFolderId: CURRENT_FOLDER_ID,
			breadcrumbIds: [PARENT_ID],
			breadcrumbComplete: false,
		});
	});

	it('非表示で残った以前の「ファイルパス」ツールバーは使わない', () => {
		render(folderPage({ breadcrumb: '' }));

		expect(readScreenContext(document, FOLDER_URL)).toEqual({
			viewType: 'FOLDER',
			currentFolderId: CURRENT_FOLDER_ID,
			breadcrumbIds: [],
			breadcrumbComplete: false,
		});
	});

	it('パンくずリストに不正な ID がある場合は祖先を使わず不完全とする', () => {
		render(
			folderPage({
				breadcrumb: completeBreadcrumb.replace(`data-id="${PARENT_ID}"`, 'data-id="bad id"'),
			}),
		);

		expect(readScreenContext(document, FOLDER_URL)).toMatchObject({
			breadcrumbIds: [],
			breadcrumbComplete: false,
		});
	});

	it('マイドライブではサイドバーのリンクからルートの ID を読む', () => {
		render(folderPage());

		expect(readScreenContext(document, MY_DRIVE_URL)).toEqual({
			viewType: 'MY_DRIVE',
			currentFolderId: ROOT_ID,
			breadcrumbIds: [],
			breadcrumbComplete: true,
		});
	});

	it('マイドライブのルートの ID を読めない場合は判定できないものとする', () => {
		render('<div></div>');

		expect(readScreenContext(document, MY_DRIVE_URL)).toEqual({
			viewType: 'MY_DRIVE',
			currentFolderId: null,
			breadcrumbIds: [],
			breadcrumbComplete: false,
		});
	});

	it('所属フォルダを判定できない画面（検索結果）では位置情報を空にする', () => {
		render(folderPage());

		expect(
			readScreenContext(document, 'https://drive.google.com/drive/u/0/search?q=report'),
		).toEqual({
			viewType: 'SEARCH',
			currentFolderId: null,
			breadcrumbIds: [],
			breadcrumbComplete: false,
		});
	});
});
