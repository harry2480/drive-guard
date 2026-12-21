import { IdentifierSchema } from '@/src/schemas/common';
import type { ResourceType } from '@/src/schemas/enums';

/**
 * Google Drive の URL とリソースの対応（要件 FR-002、FR-020）。
 *
 * - URL 入力による保護対象の登録で、URL からリソース ID と候補になる種別を取り出す
 * - 管理画面の「Google Drive で開く」に使う URL を組み立てる
 *
 * URL に含まれる表示上のアカウント番号（`/u/N/`）は識別子として使わない（FR-021）。
 * 種別を URL から確定できない形式（`open?id=` 等）は識別できないものとして拒否する（FR-002）。
 */

type DriveUrlParseFailureReason =
	/** URL として解釈できない */
	| 'INVALID_URL'
	/** Google Drive・Google ドキュメントの URL ではない（https 以外を含む） */
	| 'UNSUPPORTED_HOST'
	/** リソース ID または種別を URL から特定できない */
	| 'UNSUPPORTED_PATH';

export type DriveUrlParseResult =
	| {
			readonly ok: true;
			readonly resourceId: string;
			/**
			 * URL の形式から考えられる種別。先頭を既定値とする。
			 * 共有ドライブのルートはフォルダと同じ形式の URL のため、フォルダの URL は folder と drive の両方を候補にする
			 */
			readonly resourceTypes: readonly [ResourceType, ...ResourceType[]];
	  }
	| { readonly ok: false; readonly reason: DriveUrlParseFailureReason };

const DRIVE_HOST = 'drive.google.com';
const DOCS_HOST = 'docs.google.com';

/** Drive のリソース ID に使われる文字 */
const ID_PATTERN = '([A-Za-z0-9_-]+)';
const ACCOUNT_SEGMENT = '(?:u/\\d+/)?';

const FOLDER_PATH = new RegExp(`^/drive/${ACCOUNT_SEGMENT}folders/${ID_PATTERN}/?$`);
const FILE_PATH = new RegExp(`^/file/${ACCOUNT_SEGMENT}d/${ID_PATTERN}(?:/[^/]*)?/?$`);
const DOCS_PATH = new RegExp(
	`^/(?:document|spreadsheets|presentation|forms|drawings)/${ACCOUNT_SEGMENT}d/${ID_PATTERN}(?:/[^/]*)?/?$`,
);

const failure = (reason: DriveUrlParseFailureReason): DriveUrlParseResult => ({
	ok: false,
	reason,
});

const success = (
	resourceId: string,
	resourceTypes: readonly [ResourceType, ...ResourceType[]],
): DriveUrlParseResult =>
	IdentifierSchema.safeParse(resourceId).success
		? { ok: true, resourceId, resourceTypes }
		: failure('UNSUPPORTED_PATH');

/** 利用者が入力した URL から、リソース ID と候補の種別を取り出す */
export function parseDriveResourceUrl(input: string): DriveUrlParseResult {
	const trimmed = input.trim();
	if (!URL.canParse(trimmed)) {
		return failure('INVALID_URL');
	}
	const url = new URL(trimmed);
	if (url.protocol !== 'https:') {
		return failure('UNSUPPORTED_HOST');
	}
	if (url.hostname === DRIVE_HOST) {
		const folder = FOLDER_PATH.exec(url.pathname);
		if (folder?.[1] !== undefined) {
			return success(folder[1], ['folder', 'drive']);
		}
		const file = FILE_PATH.exec(url.pathname);
		if (file?.[1] !== undefined) {
			return success(file[1], ['file']);
		}
		return failure('UNSUPPORTED_PATH');
	}
	if (url.hostname === DOCS_HOST) {
		const doc = DOCS_PATH.exec(url.pathname);
		if (doc?.[1] !== undefined) {
			return success(doc[1], ['file']);
		}
		return failure('UNSUPPORTED_PATH');
	}
	return failure('UNSUPPORTED_HOST');
}

/** 保護対象を Google Drive で開く URL。アカウント番号は含めない */
export function buildDriveResourceUrl(resourceType: ResourceType, resourceId: string): string {
	const id = encodeURIComponent(resourceId);
	return resourceType === 'file'
		? `https://${DRIVE_HOST}/file/d/${id}/view`
		: `https://${DRIVE_HOST}/drive/folders/${id}`;
}
