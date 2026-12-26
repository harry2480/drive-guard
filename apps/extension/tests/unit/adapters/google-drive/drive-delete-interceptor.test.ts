// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	type DeleteGesture,
	GESTURE_WINDOW_MS,
	installDeleteInterceptor,
} from '@/src/adapters/google-drive/drive-delete-interceptor';
import {
	confirmDialog,
	contextMenu,
	emptyTrashBanner,
	FILE_ID,
	folderPage,
	itemGrid,
	keySequence,
	pointerSequence,
	render,
	trashPage,
} from './drive-dom-fixtures';

let clock = 0;
let gestures: DeleteGesture[] = [];
let uninstall: () => void = () => undefined;
/** Drive 側のリスナーの代わり。遮断されたイベントは届かない */
const pageListener = vi.fn();
const PAGE_EVENTS = [
	'pointerdown',
	'mousedown',
	'pointerup',
	'mouseup',
	'click',
	'keydown',
	'keyup',
];

beforeEach(() => {
	clock = 1_000_000;
	gestures = [];
	pageListener.mockClear();
	for (const type of PAGE_EVENTS) document.addEventListener(type, pageListener);
	uninstall = installDeleteInterceptor({
		target: window,
		now: () => clock,
		onDeleteGesture: (gesture) => {
			gestures.push(gesture);
		},
	});
});

afterEach(() => {
	uninstall();
	for (const type of PAGE_EVENTS) document.removeEventListener(type, pageListener);
	document.body.innerHTML = '';
});

const expectBlocked = (events: Event[]) => {
	for (const event of events) expect(event.defaultPrevented).toBe(true);
	expect(pageListener).not.toHaveBeenCalled();
};

const expectPassed = (events: Event[]) => {
	for (const event of events) expect(event.defaultPrevented).toBe(false);
	expect(pageListener).toHaveBeenCalledTimes(events.length);
	expect(gestures).toEqual([]);
};

describe('installDeleteInterceptor', () => {
	it('ツールバーのボタン内の svg をクリックした操作を、判定の依頼より前に同期的に遮断する', () => {
		const get = render(folderPage());
		const pointerdown = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });

		get('trash-icon').dispatchEvent(pointerdown);

		// dispatchEvent から戻った時点で遮断済みで、判定の依頼も1回だけ始まっている
		expect(pointerdown.defaultPrevented).toBe(true);
		expect(gestures).toEqual([{ kind: 'CONTROL', operation: 'TRASH', source: 'BUTTON' }]);
		expect(pageListener).not.toHaveBeenCalled();
	});

	it('pointerdown から click までの一連のイベントをすべて止め、判定の依頼は1回だけ行う', () => {
		const get = render(folderPage());

		const events = pointerSequence(get('trash-icon'));

		expectBlocked(events);
		expect(gestures).toHaveLength(1);
	});

	it('右クリックメニューの「ゴミ箱に移動」を遮断する', () => {
		const get = render(folderPage() + contextMenu);

		const events = pointerSequence(get('trash-item-text'));

		expectBlocked(events);
		expect(gestures).toEqual([{ kind: 'CONTROL', operation: 'TRASH', source: 'MENU' }]);
	});

	it('確認ダイアログの「ゴミ箱に移動」ボタンを遮断し、キャンセルボタンは止めない', () => {
		const get = render(folderPage() + confirmDialog);

		const cancel = pointerSequence(get('dialog-cancel-text'));
		expectPassed(cancel);

		pageListener.mockClear();
		const confirm = pointerSequence(get('dialog-confirm-text'));
		expectBlocked(confirm);
		expect(gestures).toEqual([{ kind: 'CONTROL', operation: 'TRASH', source: 'DIALOG' }]);
	});

	it('フォーカス中の確認ボタンで Enter を押した操作を遮断し、続く click で再度依頼しない', () => {
		const get = render(folderPage() + confirmDialog);
		const button = get('dialog-confirm');

		const keys = keySequence(button, 'Enter');
		const click = new MouseEvent('click', { bubbles: true, cancelable: true });
		button.dispatchEvent(click);

		expectBlocked([...keys, click]);
		expect(gestures).toHaveLength(1);
	});

	it('先行する pointerdown がない click（キーボード等で発生したもの）も遮断して判定を依頼する', () => {
		const get = render(folderPage());
		const click = new MouseEvent('click', { bubbles: true, cancelable: true });

		get('trash-button').dispatchEvent(click);

		expect(click.defaultPrevented).toBe(true);
		expect(gestures).toHaveLength(1);
	});

	it('同じ要素でも一定時間を過ぎた後のイベントは新しい操作として依頼する', () => {
		const get = render(folderPage());
		get('trash-button').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		clock += GESTURE_WINDOW_MS + 1;
		get('trash-button').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

		expect(gestures).toHaveLength(2);
	});

	it('ゴミ箱の画面の「完全に削除」と「ゴミ箱を空にする」を遮断する', () => {
		const get = render(trashPage());

		expectBlocked(pointerSequence(get('delete-forever-icon')));
		expectBlocked(pointerSequence(get('empty-trash-text')));

		expect(gestures).toEqual([
			{ kind: 'CONTROL', operation: 'PERMANENT_DELETE', source: 'BUTTON' },
			{ kind: 'CONTROL', operation: 'EMPTY_TRASH', source: 'BUTTON' },
		]);
	});

	it('ゴミ箱の案内文（「完全に削除されます」を含む）のクリックは止めない', () => {
		const get = render(emptyTrashBanner);

		expectPassed(pointerSequence(get('banner-text')));
	});

	it('選択中の行で Backspace（Mac の delete キー）を押した操作を遮断し、判定の依頼は1回だけ行う', () => {
		render(folderPage());
		const focusedRow = document.querySelector(`[data-id="${FILE_ID}"]`) as Element;

		const events = keySequence(focusedRow, 'Backspace');

		expectBlocked(events);
		expect(gestures).toEqual([{ kind: 'KEYBOARD', key: 'Backspace' }]);
	});

	it.each(['Delete', '#'])('選択中の行での %s キーを遮断する', (key) => {
		render(folderPage());
		const focusedRow = document.querySelector(`[data-id="${FILE_ID}"]`) as Element;

		expectBlocked(keySequence(focusedRow, key));
		expect(gestures).toEqual([{ kind: 'KEYBOARD', key }]);
	});

	it('キーを押し続けた繰り返し入力は遮断するが、判定を重ねて依頼しない', () => {
		render(folderPage());
		const focusedRow = document.querySelector(`[data-id="${FILE_ID}"]`) as Element;
		const first = new KeyboardEvent('keydown', {
			key: 'Backspace',
			bubbles: true,
			cancelable: true,
		});
		const repeated = new KeyboardEvent('keydown', {
			key: 'Backspace',
			repeat: true,
			bubbles: true,
			cancelable: true,
		});

		focusedRow.dispatchEvent(first);
		focusedRow.dispatchEvent(repeated);

		expectBlocked([first, repeated]);
		expect(gestures).toHaveLength(1);
	});

	it('検索欄での Backspace は止めない', () => {
		const get = render(folderPage());

		expectPassed(keySequence(get('search-input'), 'Backspace'));
	});

	it('選択がない一覧での Delete キーは止めない', () => {
		render(itemGrid({ selected: false }));
		const row = document.querySelector(`[data-id="${FILE_ID}"]`) as Element;

		expectPassed(keySequence(row, 'Delete'));
	});

	it('削除以外のボタン・メニュー項目・行のクリックは止めない', () => {
		const get = render(folderPage() + contextMenu);
		const row = document.querySelector(`[data-id="${FILE_ID}"]`) as Element;

		expectPassed([
			...pointerSequence(get('share-icon')),
			...pointerSequence(get('rename-item')),
			...pointerSequence(row),
		]);
	});

	it('解除後は遮断しない', () => {
		const get = render(folderPage());
		uninstall();

		expectPassed(pointerSequence(get('trash-icon')));
	});
});
