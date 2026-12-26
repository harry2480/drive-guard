import { labelAttributesOf } from '@/src/adapters/google-drive/drive-dom';
import { hasSelectionIn } from '@/src/adapters/google-drive/drive-selection';
import {
	type DeleteOperation,
	toDeleteOperation,
} from '@/src/adapters/google-drive/drive-ui-labels';

/**
 * イベントの対象が削除操作の要素・キー入力かを判別する（要件 FR-004）。
 *
 * 対応する経路:
 * - ツールバーのボタン（クリック対象は内側の svg・path のことが多いため祖先をたどる）
 * - 右クリックメニュー・「︙」メニューの項目（`li[role=menuitem]`）
 * - 確認ダイアログのボタン（`[role=dialog] button`）。ドラッグでゴミ箱へ移動する経路は Drive 独自の
 *   ポインター操作で HTML5 のドラッグイベントが発生しないため、この確認ダイアログが最後の遮断点になる
 * - 「ゴミ箱を空にする」ボタン（クリック対象は内側の span）
 * - アイテム一覧での Delete・Backspace（Mac の delete キー）・`#` キー
 */

/** 削除操作の要素が見つかった経路 */
export type DeleteControlSource = 'DIALOG' | 'MENU' | 'BUTTON';

export type DeleteControlMatch = {
	/** 操作の起点となる要素（ボタン・メニュー項目）。同じ操作のイベントをまとめるために使う */
	readonly control: Element;
	readonly operation: DeleteOperation;
	readonly source: DeleteControlSource;
};

/** 祖先をたどる最大の深さ。アイコンの path からボタンまでに十分な深さにする */
const MAX_ANCESTOR_DEPTH = 10;

const INTERACTIVE_ROLES = new Set([
	'button',
	'menuitem',
	'menuitemcheckbox',
	'menuitemradio',
	'link',
	'option',
	'tab',
]);

const isInteractive = (element: Element): boolean =>
	element.tagName === 'BUTTON' ||
	element.tagName === 'A' ||
	INTERACTIVE_ROLES.has(element.getAttribute('role') ?? '');

const elementOf = (target: EventTarget | null): Element | null => {
	if (target === null || typeof (target as Node).nodeType !== 'number') return null;
	const node = target as Node;
	return node.nodeType === 1 ? (node as Element) : node.parentElement;
};

const sourceOf = (element: Element): DeleteControlSource => {
	if (element.closest('[role="dialog"], [role="alertdialog"]') !== null) return 'DIALOG';
	if (element.closest('[role="menu"]') !== null) return 'MENU';
	return 'BUTTON';
};

const interactiveAncestorOrSelf = (element: Element): Element => {
	let current: Element | null = element;
	for (let depth = 0; current !== null && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
		if (isInteractive(current)) return current;
		current = current.parentElement;
	}
	return element;
};

/**
 * イベントの対象から祖先をたどり、削除操作のボタン・メニュー項目を探す。
 * 各要素の aria-label・data-tooltip を調べ、操作可能な要素（ボタン等）ではテキストも調べる。
 * 削除操作でない操作可能な要素に到達したら、それより外側は調べない（大きな領域を誤って対象にしない）
 */
export const findDeleteControl = (target: EventTarget | null): DeleteControlMatch | null => {
	let element = elementOf(target);
	for (let depth = 0; element !== null && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
		for (const label of labelAttributesOf(element)) {
			const operation = toDeleteOperation(label);
			if (operation !== null) {
				const control = interactiveAncestorOrSelf(element);
				return { control, operation, source: sourceOf(control) };
			}
		}
		if (isInteractive(element)) {
			const operation = toDeleteOperation(element.textContent ?? '');
			return operation === null ? null : { control: element, operation, source: sourceOf(element) };
		}
		element = element.parentElement;
	}
	return null;
};

/** Delete・Backspace（Mac の delete キー）・Drive のショートカット `#` */
const DELETE_KEYS = new Set(['Delete', 'Backspace', '#']);

/** フォーカス中の要素でボタン・メニュー項目を実行するキー */
const ACTIVATION_KEYS = new Set(['Enter', ' ', 'Spacebar']);

export const isDeleteKey = (key: string): boolean => DELETE_KEYS.has(key);
export const isActivationKey = (key: string): boolean => ACTIVATION_KEYS.has(key);

const EDITABLE_SELECTOR =
	'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"]';

/** 文字入力中の要素か（検索欄・名前の変更等での Backspace を削除として扱わない） */
const isEditable = (element: Element): boolean =>
	element.closest(EDITABLE_SELECTOR) !== null ||
	(element as Partial<HTMLElement>).isContentEditable === true;

/**
 * 削除キーの入力を削除操作として扱うか。
 * 対象がアイテム一覧（`[role=grid]`）の中にあり、一覧に選択中の行があり、文字入力中でない場合だけ扱う
 */
export const isKeyboardDeleteTarget = (target: EventTarget | null): boolean => {
	const element = elementOf(target);
	if (element === null || isEditable(element)) return false;
	const grid = element.closest('[role="grid"]');
	return grid !== null && hasSelectionIn(grid);
};
