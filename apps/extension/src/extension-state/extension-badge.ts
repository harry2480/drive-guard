import type { ExtensionState } from '@/src/schemas/local-settings';

/**
 * 拡張機能バッジ（要件 13.4）。
 *
 * 状態ごとに文言と背景色の両方を変え、色だけに頼らずに状態を識別できるようにする。
 * `chrome.action` のバッジ表示は manifest の権限を必要としない。
 */

export type BadgeAppearance = {
	readonly text: string;
	/** 背景色（白文字で読めるコントラストの色） */
	readonly color: string;
};

export const BADGE_APPEARANCES: Readonly<Record<ExtensionState, BadgeAppearance>> = {
	SETUP_REQUIRED: { text: 'SET', color: '#1D4ED8' },
	INITIALIZING: { text: '...', color: '#4B5563' },
	ACTIVE: { text: 'ON', color: '#15803D' },
	DEGRADED: { text: 'WARN', color: '#B45309' },
	ERROR: { text: 'ERR', color: '#B91C1C' },
};

/** `chrome.action` のうちバッジ表示に使う操作（単体テストではフェイクに差し替える） */
export type BadgeAction = {
	setBadgeText(details: { text: string }): Promise<void>;
	setBadgeBackgroundColor(details: { color: string }): Promise<void>;
};

/** 状態に対応するバッジを表示する。失敗した場合は reject する */
export const applyExtensionBadge = async (
	action: BadgeAction,
	state: ExtensionState,
): Promise<void> => {
	const { text, color } = BADGE_APPEARANCES[state];
	await action.setBadgeBackgroundColor({ color });
	await action.setBadgeText({ text });
};
