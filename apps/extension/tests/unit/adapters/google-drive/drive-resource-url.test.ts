import {
	buildDriveResourceUrl,
	parseDriveResourceUrl,
} from '@/src/adapters/google-drive/drive-resource-url';
import { describe, expect, it } from 'vitest';

describe('parseDriveResourceUrl', () => {
	it.each([
		['https://drive.google.com/drive/folders/folderId_1-a', 'folderId_1-a'],
		['https://drive.google.com/drive/u/1/folders/folderId_1-a?usp=sharing', 'folderId_1-a'],
		['  https://drive.google.com/drive/folders/folderId_1-a/  ', 'folderId_1-a'],
	])('フォルダの URL（%s）はフォルダと共有ドライブを候補にする', (url, resourceId) => {
		expect(parseDriveResourceUrl(url)).toEqual({
			ok: true,
			resourceId,
			resourceTypes: ['folder', 'drive'],
		});
	});

	it.each([
		['https://drive.google.com/file/d/fileId123/view?usp=sharing', 'fileId123'],
		['https://drive.google.com/file/u/0/d/fileId123', 'fileId123'],
		['https://docs.google.com/document/d/docId456/edit#heading=h.1', 'docId456'],
		['https://docs.google.com/spreadsheets/u/2/d/sheetId789/edit', 'sheetId789'],
		['https://docs.google.com/presentation/d/slideId/', 'slideId'],
	])('ファイルの URL（%s）はファイルとして読み取る', (url, resourceId) => {
		expect(parseDriveResourceUrl(url)).toEqual({ ok: true, resourceId, resourceTypes: ['file'] });
	});

	it('表示上のアカウント番号（/u/N/）は識別子に含めない', () => {
		const result = parseDriveResourceUrl('https://drive.google.com/drive/u/3/folders/abc');
		expect(result).toMatchObject({ ok: true, resourceId: 'abc' });
	});

	it.each([
		['', 'INVALID_URL'],
		['drive.google.com/drive/folders/abc', 'INVALID_URL'],
		['http://drive.google.com/drive/folders/abc', 'UNSUPPORTED_HOST'],
		['https://example.com/drive/folders/abc', 'UNSUPPORTED_HOST'],
		['https://drive.google.com.example.com/drive/folders/abc', 'UNSUPPORTED_HOST'],
		// 種別を URL から確定できない形式は識別できないものとして拒否する（FR-002）
		['https://drive.google.com/open?id=abc', 'UNSUPPORTED_PATH'],
		['https://drive.google.com/drive/my-drive', 'UNSUPPORTED_PATH'],
		['https://drive.google.com/drive/folders/', 'UNSUPPORTED_PATH'],
		['https://drive.google.com/drive/folders/abc/def', 'UNSUPPORTED_PATH'],
		['https://docs.google.com/unknown/d/abc', 'UNSUPPORTED_PATH'],
	])('識別できない URL（%s）は %s として拒否する', (url, reason) => {
		expect(parseDriveResourceUrl(url)).toEqual({ ok: false, reason });
	});
});

describe('buildDriveResourceUrl', () => {
	it('種別に応じた Google Drive の URL を返す', () => {
		expect(buildDriveResourceUrl('file', 'file-1')).toBe(
			'https://drive.google.com/file/d/file-1/view',
		);
		expect(buildDriveResourceUrl('folder', 'folder-1')).toBe(
			'https://drive.google.com/drive/folders/folder-1',
		);
		expect(buildDriveResourceUrl('drive', 'drive-1')).toBe(
			'https://drive.google.com/drive/folders/drive-1',
		);
	});

	it('リソース ID をエンコードする', () => {
		expect(buildDriveResourceUrl('file', 'a/b?c')).toBe(
			'https://drive.google.com/file/d/a%2Fb%3Fc/view',
		);
	});

	it('組み立てた URL を読み取ると同じリソース ID になる', () => {
		const url = buildDriveResourceUrl('folder', 'folderId_1');
		expect(parseDriveResourceUrl(url)).toMatchObject({ ok: true, resourceId: 'folderId_1' });
	});
});
