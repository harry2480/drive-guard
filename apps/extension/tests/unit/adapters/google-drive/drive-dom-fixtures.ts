/**
 * Google Drive の画面を模した DOM フィクスチャ（2026年12月に実機の日本語 UI で記録した構造を再現）。
 * ID・名前・アカウントはすべて架空の値で、実在のデータを含めない。
 */

export const ROOT_ID = 'RootFolder0000';
export const PARENT_ID = 'ParentFolder0001';
export const CURRENT_FOLDER_ID = 'CurrentFolder0002';
export const FILE_ID = 'FileId_A0001';
export const FOLDER_ID = 'FolderId_B0002';
export const SHORTCUT_ID = 'ShortcutId_C0003';
export const UNSELECTED_ID = 'FileId_D0004';

export const USER_EMAIL = 'user@example.com';
const OWNER_EMAIL = 'owner@example.org';

export const FOLDER_URL = `https://drive.google.com/drive/u/1/folders/${CURRENT_FOLDER_ID}`;
export const MY_DRIVE_URL = 'https://drive.google.com/drive/u/0/my-drive';
export const TRASH_URL = 'https://drive.google.com/drive/u/0/trash';

/** アカウントボタン。aria-label の表示名とメールアドレスの間は改行 */
export const accountButton = (
	label = `Google アカウント: テスト ユーザー\n(${USER_EMAIL})`,
): string => `<a role="button" href="#account" aria-label="${label}"><img alt=""></a>`;

const sidebar = `
<div class="sidebar">
	<div role="link" data-id="${ROOT_ID}" aria-label="マイドライブ"><span>マイドライブ</span></div>
	<div role="link" aria-label="ゴミ箱"><span>ゴミ箱</span></div>
</div>`;

/** ルート（マイドライブ）から始まるパンくずリスト */
export const completeBreadcrumb = `
<nav role="navigation">
	<div role="list">
		<div role="listitem"><div role="link" data-id="${ROOT_ID}">マイドライブ</div></div>
		<div role="listitem"><div role="link" data-id="${PARENT_ID}">親フォルダ</div></div>
		<div role="listitem"><div>現在のフォルダ</div></div>
	</div>
</nav>`;

/** 深い階層で上位が「パスを表示」ボタンに隠れたパンくずリスト */
export const incompleteBreadcrumb = `
<nav role="navigation">
	<div role="list">
		<div role="listitem"><div role="button" aria-label="パスを表示"><svg></svg></div></div>
		<div role="listitem"><div role="link" data-id="${PARENT_ID}">親フォルダ</div></div>
		<div role="listitem"><div>現在のフォルダ</div></div>
	</div>
</nav>`;

/** 以前のフォルダの「ファイルパス」ツールバー。非表示のまま DOM に残る */
const leftoverFilePath = `
<div hidden>
	<div role="toolbar" aria-label="ファイルパス">
		<div data-breadcrumb-id="LeftoverFolder9999">古いフォルダ</div>
	</div>
</div>`;

const toolbar = `
<div role="toolbar" aria-label="アクション">
	<div role="button" id="share-button" aria-label="共有" data-tooltip="共有"><svg><path id="share-icon"></path></svg></div>
	<div role="button" id="trash-button" aria-label="ゴミ箱に移動 Delete" data-tooltip="ゴミ箱に移動（Delete）">
		<svg><path id="trash-icon"></path></svg>
	</div>
</div>`;

const trashToolbar = `
<div role="toolbar" aria-label="アクション">
	<div role="button" id="restore-button" aria-label="ゴミ箱から復元"><svg><path id="restore-icon"></path></svg></div>
	<div role="button" id="delete-forever-button" aria-label="完全に削除"><svg><path id="delete-forever-icon"></path></svg></div>
</div>`;

const row = (id: string, label: string, selected: boolean): string => `
<tr role="row" data-id="${id}" aria-selected="${selected}" tabindex="${selected ? 0 : -1}">
	<td><div data-tooltip="${label}"><span>${label}</span></div></td>
	<td><span aria-label="オーナー: ${OWNER_EMAIL}">${OWNER_EMAIL}</span></td>
</tr>`;

/** 3行を選択したアイテム一覧（ファイル・フォルダ・ショートカット）と未選択の1行 */
export const itemGrid = (options: { selected?: boolean } = {}): string => {
	const selected = options.selected ?? true;
	return `
<table role="grid" aria-label="アイテムリスト">
	<tbody>
		${row(FILE_ID, '報告書 PDF', selected)}
		${row(FOLDER_ID, '資料 フォルダ', selected)}
		${row(SHORTCUT_ID, 'リンク ショートカット', selected)}
		${row(UNSELECTED_ID, '議事録 Google ドキュメント', false)}
	</tbody>
</table>`;
};

export const contextMenu = `
<ul role="menu" aria-label="ファイル">
	<li role="menuitem" id="rename-item" aria-label="名前を変更"><span>名前を変更</span></li>
	<li role="menuitem" id="trash-item" aria-label="ゴミ箱に移動, Delete"><span id="trash-item-text">ゴミ箱に移動</span></li>
</ul>`;

export const confirmDialog = `
<div role="dialog" aria-label="ゴミ箱に移動しますか？">
	<div>選択したアイテムをゴミ箱に移動します</div>
	<button id="dialog-cancel"><span id="dialog-cancel-text">キャンセル</span></button>
	<button id="dialog-confirm"><span id="dialog-confirm-text">ゴミ箱に移動</span></button>
</div>`;

export const emptyTrashBanner = `
<div class="banner">
	<span id="banner-text">ゴミ箱内のアイテムは 30 日後に完全に削除されます</span>
	<button id="empty-trash"><span id="empty-trash-text">ゴミ箱を空にする</span></button>
</div>`;

const searchBox = `<input type="text" id="search-input" aria-label="ドライブで検索">`;

/** フォルダ画面（パンくずリストはルートから表示） */
export const folderPage = (options: { breadcrumb?: string; selected?: boolean } = {}): string => `
<header>${searchBox}${accountButton()}</header>
${sidebar}
${leftoverFilePath}
${options.breadcrumb ?? completeBreadcrumb}
${toolbar}
${itemGrid({ selected: options.selected })}`;

/** ゴミ箱の画面 */
export const trashPage = (): string => `
<header>${accountButton()}</header>
${sidebar}
${emptyTrashBanner}
${trashToolbar}
${itemGrid()}`;

/** body の中身を置き換え、id で要素を取り出す関数を返す */
export const render = (html: string) => {
	document.body.innerHTML = html;
	return (id: string): Element => {
		const element = document.getElementById(id);
		if (element === null) throw new Error(`fixture element not found: ${id}`);
		return element;
	};
};

/** pointerdown から click までの一連のイベントを送り、各イベントを返す */
export const pointerSequence = (target: Element): Event[] => {
	const events = [
		new PointerEvent('pointerdown', { bubbles: true, cancelable: true }),
		new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
		new PointerEvent('pointerup', { bubbles: true, cancelable: true }),
		new MouseEvent('mouseup', { bubbles: true, cancelable: true }),
		new MouseEvent('click', { bubbles: true, cancelable: true }),
	];
	for (const event of events) target.dispatchEvent(event);
	return events;
};

export const keySequence = (target: Element, key: string): Event[] => {
	const events = ['keydown', 'keyup'].map(
		(type) => new KeyboardEvent(type, { key, bubbles: true, cancelable: true }),
	);
	for (const event of events) target.dispatchEvent(event);
	return events;
};
