import { describe, expect, it, vi } from 'vitest';
import {
	applyExtensionBadge,
	BADGE_APPEARANCES,
	type BadgeAction,
} from '@/src/extension-state/extension-badge';
import { EXTENSION_STATES } from '@/src/schemas/local-settings';

const createFakeAction = () => ({
	setBadgeText: vi.fn<BadgeAction['setBadgeText']>(() => Promise.resolve()),
	setBadgeBackgroundColor: vi.fn<BadgeAction['setBadgeBackgroundColor']>(() => Promise.resolve()),
});

describe('BADGE_APPEARANCES', () => {
	it('要件 13.4 のバッジ文言に対応する', () => {
		expect(Object.fromEntries(EXTENSION_STATES.map((s) => [s, BADGE_APPEARANCES[s].text]))).toEqual(
			{
				SETUP_REQUIRED: 'SET',
				INITIALIZING: '...',
				ACTIVE: 'ON',
				DEGRADED: 'WARN',
				ERROR: 'ERR',
			},
		);
	});

	it('状態ごとに異なる背景色を使う', () => {
		const colors = EXTENSION_STATES.map((s) => BADGE_APPEARANCES[s].color);
		expect(new Set(colors).size).toBe(EXTENSION_STATES.length);
	});
});

describe('applyExtensionBadge', () => {
	it.each(EXTENSION_STATES)('%s のバッジ文言と背景色を設定する', async (state) => {
		const action = createFakeAction();
		await applyExtensionBadge(action, state);
		expect(action.setBadgeText).toHaveBeenCalledWith({ text: BADGE_APPEARANCES[state].text });
		expect(action.setBadgeBackgroundColor).toHaveBeenCalledWith({
			color: BADGE_APPEARANCES[state].color,
		});
	});

	it('バッジの更新に失敗したら reject する', async () => {
		const action = createFakeAction();
		action.setBadgeText.mockRejectedValue(new Error('action unavailable'));
		await expect(applyExtensionBadge(action, 'ERROR')).rejects.toThrow('action unavailable');
	});
});
