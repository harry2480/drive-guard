import { describe, expect, it } from 'vitest';
import {
	matchesLabel,
	MY_DRIVE_LABELS,
	normalizeLabel,
	toDeleteOperation,
} from '@/src/adapters/google-drive/drive-ui-labels';

describe('drive-ui-labels', () => {
	it.each([
		['ゴミ箱に移動 Delete', 'TRASH'],
		['ゴミ箱に移動, Delete', 'TRASH'],
		['ゴミ箱に移動（Delete）', 'TRASH'],
		['ゴミ箱に移動', 'TRASH'],
		['完全に削除', 'PERMANENT_DELETE'],
		['ゴミ箱を空にする', 'EMPTY_TRASH'],
		['共有ドライブを削除', 'DELETE_SHARED_DRIVE'],
		['Move to trash (Delete)', 'TRASH'],
		['Delete forever', 'PERMANENT_DELETE'],
	])('「%s」を %s の操作として判別する', (label, operation) => {
		expect(toDeleteOperation(label)).toBe(operation);
	});

	it.each([
		'ゴミ箱',
		'ゴミ箱から復元',
		'ゴミ箱内のアイテムは 30 日後に完全に削除されます',
		'ゴミ箱に移動しますか？',
		'キャンセル',
		'Delete',
		'',
	])('「%s」は削除操作として扱わない', (label) => {
		expect(toDeleteOperation(label)).toBeNull();
	});

	it('区切りのない語末の del はショートカット表記として除かない', () => {
		expect(normalizeLabel('Model')).toBe('model');
		expect(normalizeLabel('  ゴミ箱に移動\n Delete ')).toBe('ゴミ箱に移動');
	});

	it('matchesLabel は正規化して比較し、空の文言は一致としない', () => {
		expect(matchesLabel(' マイドライブ ', MY_DRIVE_LABELS)).toBe(true);
		expect(matchesLabel('my drive', MY_DRIVE_LABELS)).toBe(true);
		expect(matchesLabel('', MY_DRIVE_LABELS)).toBe(false);
	});
});
