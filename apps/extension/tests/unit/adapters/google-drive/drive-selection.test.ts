// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
	parseRowLabel,
	readListedTargets,
	readSelectedTargets,
} from '@/src/adapters/google-drive/drive-selection';
import {
	FILE_ID,
	FOLDER_ID,
	itemGrid,
	render,
	SHORTCUT_ID,
	UNSELECTED_ID,
} from './drive-dom-fixtures';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('parseRowLabel', () => {
	it.each<[string, string, string, boolean?]>([
		['資料 フォルダ', 'folder', '資料'],
		['リンク ショートカット', 'shortcut', 'リンク'],
		['Link Shortcut', 'shortcut', 'Link'],
		['Notes Folder', 'folder', 'Notes'],
		['報告書 PDF', 'file', '報告書'],
		['議事録 Google ドキュメント', 'file', '議事録'],
		['名前だけ', 'file', '名前だけ', false],
		['', 'file', '', false],
	])('「%s」は %s として扱う', (label, resourceType, name, typeConfirmed = true) => {
		expect(parseRowLabel(label)).toEqual({ resourceType, name, typeConfirmed });
	});

	it('フォルダへのショートカットはフォルダではなくショートカットとして扱う', () => {
		expect(parseRowLabel('リンク フォルダのショートカット').resourceType).toBe('shortcut');
	});
});

describe('readSelectedTargets', () => {
	it('選択中のすべての行を種別付きで読み取る（フォーカス中の行に限らない）', () => {
		render(itemGrid());

		expect(readSelectedTargets(document)).toEqual({
			ok: true,
			targets: [
				{ resourceId: FILE_ID, resourceType: 'file', name: '報告書' },
				{ resourceId: FOLDER_ID, resourceType: 'folder', name: '資料' },
				{ resourceId: SHORTCUT_ID, resourceType: 'shortcut', name: 'リンク' },
			],
		});
	});

	it('種別を指定した場合はその種別にする（共有ドライブの削除）', () => {
		render(itemGrid());

		const result = readSelectedTargets(document, 'drive');
		expect(result.ok && result.targets.every((target) => target.resourceType === 'drive')).toBe(
			true,
		);
	});

	it('選択がない場合は NO_TARGETS', () => {
		render(itemGrid({ selected: false }));

		expect(readSelectedTargets(document)).toEqual({ ok: false, reason: 'NO_TARGETS' });
	});

	it('ID を正しく読めない行が1つでもあれば対象集合を確定しない（Fail Closed）', () => {
		render(itemGrid().replace(`data-id="${FOLDER_ID}"`, 'data-id="../etc"'));

		expect(readSelectedTargets(document)).toEqual({ ok: false, reason: 'INVALID_TARGET' });
	});
});

describe('readListedTargets', () => {
	it('一覧に表示されているすべての行を読み取る', () => {
		render(itemGrid());

		const result = readListedTargets(document);
		expect(result.ok && result.targets.map((target) => target.resourceId)).toEqual([
			FILE_ID,
			FOLDER_ID,
			SHORTCUT_ID,
			UNSELECTED_ID,
		]);
	});
});
