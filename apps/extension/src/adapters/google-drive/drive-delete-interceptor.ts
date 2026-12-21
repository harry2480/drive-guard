import {
	type DeleteControlSource,
	findDeleteControl,
	isActivationKey,
	isDeleteKey,
	isKeyboardDeleteTarget,
} from '@/src/adapters/google-drive/drive-delete-control';
import type { DeleteOperation } from '@/src/adapters/google-drive/drive-ui-labels';

/**
 * 削除操作のイベントを同期的に遮断する（要件 FR-004、FR-005）。
 *
 * - window のキャプチャフェーズで受け取り、Drive のリスナーより先に処理する
 * - 遮断（preventDefault・stopImmediatePropagation）はリスナー内で同期的に行い、非同期処理の前に済ませる。
 *   デバウンスしない
 * - pointerdown を止めても click は発生するため、同じ操作の pointerdown・mousedown・pointerup・mouseup・click を
 *   すべて止める。キー入力も keydown・keypress・keyup を止める
 * - 判定の依頼（onDeleteGesture）は1回の操作につき1回だけ行う。pointerdown・keydown で新しい操作を始め、
 *   同じ要素・キーに続くイベントは遮断だけ行う。先行するイベントがない場合（キーボード操作で発生した click 等）は
 *   続くイベントでも新しい操作として扱う
 */

export type DeleteGesture =
	| {
			readonly kind: 'CONTROL';
			readonly operation: DeleteOperation;
			readonly source: DeleteControlSource;
	  }
	/** アイテム一覧での削除キー。操作種別は画面（ゴミ箱かどうか）で決まる */
	| { readonly kind: 'KEYBOARD'; readonly key: string };

export type DeleteInterceptorOptions = {
	/** リスナーを登録する対象。本番では window */
	readonly target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
	/** 現在時刻（エポックミリ秒）。本番では `Date.now` */
	readonly now: () => number;
	/** 遮断した操作ごとに1回、同期的に呼ぶ。この中で DOM を読み、非同期の判定を始める */
	readonly onDeleteGesture: (gesture: DeleteGesture) => void;
};

/** 同じ操作として扱うイベントの間隔の上限 */
export const GESTURE_WINDOW_MS = 1000;

/** pointerdown に続いて同じ操作で発生するイベント */
const POINTER_FOLLOW_EVENTS = ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;
const KEY_FOLLOW_EVENTS = ['keypress', 'keyup'] as const;

const block = (event: Event): void => {
	event.preventDefault();
	event.stopImmediatePropagation();
};

/** 操作の起点。ボタン・メニュー項目は要素、削除キーはキー名で区別する */
type GestureAnchor = Element | `key:${string}`;

/** イベントの遮断を開始する。戻り値の関数でリスナーを解除する */
export const installDeleteInterceptor = (options: DeleteInterceptorOptions): (() => void) => {
	const { target, now, onDeleteGesture } = options;
	let active: { readonly anchor: GestureAnchor; readonly at: number } | null = null;

	const isActive = (anchor: GestureAnchor): boolean =>
		active !== null && active.anchor === anchor && now() - active.at <= GESTURE_WINDOW_MS;

	const begin = (anchor: GestureAnchor, gesture: DeleteGesture): void => {
		active = { anchor, at: now() };
		onDeleteGesture(gesture);
	};

	/** 要素の操作を遮断する。startsGesture が true なら常に新しい操作として判定を依頼する */
	const handleControl = (event: Event, startsGesture: boolean): boolean => {
		const match = findDeleteControl(event.target);
		if (match === null) return false;
		block(event);
		if (startsGesture || !isActive(match.control)) {
			begin(match.control, { kind: 'CONTROL', operation: match.operation, source: match.source });
		}
		return true;
	};

	const handleDeleteKey = (event: KeyboardEvent, startsGesture: boolean): void => {
		if (!isDeleteKey(event.key) || !isKeyboardDeleteTarget(event.target)) return;
		block(event);
		const anchor: GestureAnchor = `key:${event.key}`;
		if (startsGesture || !isActive(anchor)) begin(anchor, { kind: 'KEYBOARD', key: event.key });
	};

	const onPointerDown = (event: Event): void => {
		handleControl(event, true);
	};
	const onPointerFollow = (event: Event): void => {
		handleControl(event, false);
	};
	const onKeyDown = (event: Event): void => {
		const keyboard = event as KeyboardEvent;
		if (keyboard.isComposing) return;
		if (isActivationKey(keyboard.key) && handleControl(event, !keyboard.repeat)) return;
		handleDeleteKey(keyboard, !keyboard.repeat);
	};
	const onKeyFollow = (event: Event): void => {
		const keyboard = event as KeyboardEvent;
		if (keyboard.isComposing) return;
		if (isActivationKey(keyboard.key) && handleControl(event, false)) return;
		handleDeleteKey(keyboard, false);
	};

	const listeners: [string, (event: Event) => void][] = [
		['pointerdown', onPointerDown],
		...POINTER_FOLLOW_EVENTS.map(
			(type) => [type, onPointerFollow] as [string, (event: Event) => void],
		),
		['keydown', onKeyDown],
		...KEY_FOLLOW_EVENTS.map((type) => [type, onKeyFollow] as [string, (event: Event) => void]),
	];
	for (const [type, listener] of listeners) {
		target.addEventListener(type, listener, { capture: true });
	}
	return () => {
		for (const [type, listener] of listeners) {
			target.removeEventListener(type, listener, { capture: true });
		}
	};
};
