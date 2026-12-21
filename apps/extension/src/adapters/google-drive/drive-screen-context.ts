import {
	accessibleTextOf,
	childrenWithRole,
	DriveResourceIdSchema,
	isInsideHidden,
	readResourceId,
} from '@/src/adapters/google-drive/drive-dom';
import { matchesLabel, MY_DRIVE_LABELS } from '@/src/adapters/google-drive/drive-ui-labels';
import type { ScreenContext, ViewType } from '@/src/messaging/message-contract';

/**
 * 表示中の画面の位置情報（画面種別・現在のフォルダ・パンくずリスト）を読み取る（要件 10.2、10.4）。
 *
 * - 画面種別と現在のフォルダは URL から決める
 * - 祖先フォルダは表示中のパンくずリスト（`nav[role=navigation] > [role=list] > [role=listitem]`）から読む。
 *   以前のフォルダの「ファイルパス」ツールバー（`[data-breadcrumb-id]`）は非表示のまま DOM に残るため使わない
 * - ルートまで確認できない場合は breadcrumbComplete を false にする（判定側で祖先情報の不足として扱う）
 */

const DRIVE_HOST = 'drive.google.com';
const DRIVE_PATH_PATTERN = /^\/drive\/(?:u\/(\d+)\/)?(.*)$/;

/** URL の最初のパス要素と画面種別の対応（フォルダは ID を伴うため別に扱う） */
const VIEW_TYPE_BY_SEGMENT: Readonly<Record<string, ViewType>> = {
	'my-drive': 'MY_DRIVE',
	recent: 'RECENT',
	starred: 'STARRED',
	search: 'SEARCH',
	trash: 'TRASH',
	'shared-with-me': 'SHARED_WITH_ME',
	// 共有ドライブの一覧。共有ドライブ内のフォルダは通常のフォルダと同じ URL のため区別できない
	'shared-drives': 'SHARED_DRIVE',
};

export type DriveLocation = {
	readonly viewType: ViewType;
	/** URL が示すフォルダの ID。フォルダ画面以外は null */
	readonly folderId: string | null;
	/** URL の `/u/N/` の N。表示上の番号で、恒久的な識別子には使わない（FR-021） */
	readonly accountIndex: number | null;
};

const OTHER_LOCATION: DriveLocation = { viewType: 'OTHER', folderId: null, accountIndex: null };

/** Drive の URL から画面種別・フォルダ ID・表示上のアカウント番号を読み取る */
export const parseDriveLocation = (href: string): DriveLocation => {
	if (!URL.canParse(href)) return OTHER_LOCATION;
	const url = new URL(href);
	if (url.hostname !== DRIVE_HOST) return OTHER_LOCATION;
	const match = DRIVE_PATH_PATTERN.exec(url.pathname);
	if (match === null) return OTHER_LOCATION;
	const accountIndex = match[1] === undefined ? null : Number.parseInt(match[1], 10);
	const [first = '', second] = (match[2] ?? '').split('/').filter((segment) => segment !== '');
	if (first === 'folders') {
		const folderId = DriveResourceIdSchema.safeParse(second);
		return folderId.success
			? { viewType: 'FOLDER', folderId: folderId.data, accountIndex }
			: { ...OTHER_LOCATION, accountIndex };
	}
	return { viewType: VIEW_TYPE_BY_SEGMENT[first] ?? 'OTHER', folderId: null, accountIndex };
};

type Breadcrumb = {
	/** 表示順（ルート側から）の祖先フォルダの ID */
	readonly ids: readonly string[];
	/** 先頭の項目がマイドライブ（ルート）へのリンクか */
	readonly startsAtRoot: boolean;
	/** すべてのリンクの ID を正しく読み取れたか */
	readonly valid: boolean;
};

const EMPTY_BREADCRUMB: Breadcrumb = { ids: [], startsAtRoot: false, valid: true };

const findBreadcrumbItems = (document: Document): Element[] => {
	for (const nav of Array.from(document.querySelectorAll('nav[role="navigation"]'))) {
		if (isInsideHidden(nav)) continue;
		const items = childrenWithRole(nav, 'list').flatMap((list) =>
			childrenWithRole(list, 'listitem'),
		);
		if (items.length > 0) return items;
	}
	return [];
};

const linkOf = (item: Element): Element | null => item.querySelector('[role="link"][data-id]');

const readBreadcrumb = (document: Document): Breadcrumb => {
	const items = findBreadcrumbItems(document);
	if (items.length === 0) return EMPTY_BREADCRUMB;
	const ids: string[] = [];
	let valid = true;
	for (const item of items) {
		const link = linkOf(item);
		// 現在のフォルダの項目と「パスを表示」ボタンはリンクを持たない
		if (link === null) continue;
		const id = readResourceId(link, 'data-id');
		if (id === null) {
			valid = false;
			continue;
		}
		ids.push(id);
	}
	const firstLink = items[0] === undefined ? null : linkOf(items[0]);
	const startsAtRoot =
		firstLink !== null && matchesLabel(accessibleTextOf(firstLink), MY_DRIVE_LABELS);
	return { ids, startsAtRoot, valid };
};

/** サイドバー等のマイドライブへのリンクからルートフォルダの ID を読む。読めない・複数ある場合は null */
const readMyDriveRootId = (document: Document): string | null => {
	const ids = new Set<string>();
	for (const link of Array.from(document.querySelectorAll('[role="link"][data-id]'))) {
		if (isInsideHidden(link) || !matchesLabel(accessibleTextOf(link), MY_DRIVE_LABELS)) continue;
		const id = readResourceId(link, 'data-id');
		if (id === null) return null;
		ids.add(id);
	}
	const [only] = ids;
	return ids.size === 1 && only !== undefined ? only : null;
};

/** 表示中の画面の位置情報を読み取る */
export const readScreenContext = (document: Document, href: string): ScreenContext => {
	const location = parseDriveLocation(href);
	switch (location.viewType) {
		case 'FOLDER': {
			const breadcrumb = readBreadcrumb(document);
			const currentFolderId = location.folderId;
			// 直近の親から順に並べ、現在のフォルダ自身は含めない
			const breadcrumbIds = breadcrumb.valid
				? [...breadcrumb.ids].reverse().filter((id) => id !== currentFolderId)
				: [];
			return {
				viewType: 'FOLDER',
				currentFolderId,
				breadcrumbIds,
				breadcrumbComplete: breadcrumb.valid && breadcrumb.startsAtRoot,
			};
		}
		case 'MY_DRIVE': {
			// マイドライブの直下はルート自身が現在のフォルダで、祖先はない
			const currentFolderId = readMyDriveRootId(document);
			return {
				viewType: 'MY_DRIVE',
				currentFolderId,
				breadcrumbIds: [],
				breadcrumbComplete: currentFolderId !== null,
			};
		}
		default:
			// 最近使用・スター付き・検索結果等では所属フォルダを画面から判定できない（要件 10.4）
			return {
				viewType: location.viewType,
				currentFolderId: null,
				breadcrumbIds: [],
				breadcrumbComplete: false,
			};
	}
};
