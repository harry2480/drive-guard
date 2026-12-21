import { describe, expect, it, vi } from 'vitest';
import { createAuthWindowLauncher } from '@/src/operations/auth-window';

const AUTH_PAGE_URL = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/auth.html';
const REQUEST_ID = '00000000-0000-4000-8000-000000000001';

const setup = (created: { id?: number } | undefined = { id: 42 }) => {
	let removed: ((windowId: number) => void) | null = null;
	const windows = {
		create: vi.fn(async () => created),
		onRemoved: {
			addListener: (listener: (windowId: number) => void) => {
				removed = listener;
			},
		},
	};
	const onClosed = vi.fn();
	const launcher = createAuthWindowLauncher({ windows, authPageUrl: AUTH_PAGE_URL, onClosed });
	return { launcher, windows, onClosed, remove: (id: number) => removed?.(id) };
};

describe('createAuthWindowLauncher', () => {
	it('認証画面を拡張機能のウィンドウとして開く', async () => {
		const t = setup();
		await t.launcher.open(REQUEST_ID);
		expect(t.windows.create).toHaveBeenCalledWith(
			expect.objectContaining({ url: `${AUTH_PAGE_URL}?requestId=${REQUEST_ID}`, type: 'popup' }),
		);
	});

	it('開いたウィンドウが閉じられたら通知する。他のウィンドウは無視する', async () => {
		const t = setup();
		await t.launcher.open(REQUEST_ID);
		t.remove(1);
		expect(t.onClosed).not.toHaveBeenCalled();
		t.remove(42);
		t.remove(42);
		expect(t.onClosed).toHaveBeenCalledTimes(1);
		expect(t.onClosed).toHaveBeenCalledWith(REQUEST_ID);
	});

	it('ウィンドウを開けない場合は reject する', async () => {
		const t = setup();
		t.windows.create.mockRejectedValueOnce(new Error('failed'));
		await expect(t.launcher.open(REQUEST_ID)).rejects.toThrow('failed');
	});
});
