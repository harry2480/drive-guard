import { buildAuthPageUrl } from '@/src/operations/auth-request-port';

/**
 * 追加認証画面（UI-007）を拡張機能のウィンドウとして開き、閉じられたことを検知する（要件 FR-012）。
 *
 * Drive のページ内ではなく拡張機能自身のページで認証させる。
 * ウィンドウが閉じられた場合は onClosed で通知し、認証待ちの操作をキャンセルとして扱う（AC-021・AC-038）。
 * `windows` API は追加の権限なしで使える（要件 14.2）。
 * chrome のイベントリスナーは Service Worker の起動直後に同期的に登録する必要があるため、生成時に登録する。
 */

/** `windows` API のうち使う部分。単体テストではフェイクに差し替える */
export type AuthWindows = {
	create(options: {
		url: string;
		type: 'popup';
		width: number;
		height: number;
		focused: boolean;
	}): Promise<{ id?: number } | undefined>;
	readonly onRemoved: { addListener(listener: (windowId: number) => void): void };
};

export type AuthWindowLauncherDependencies = {
	/** 本番では `browser.windows` */
	readonly windows: AuthWindows;
	/** 認証画面の URL（`runtime.getURL('/auth.html')`） */
	readonly authPageUrl: string;
	/** 認証画面のウィンドウが閉じられた */
	readonly onClosed: (requestId: string) => void;
};

export type AuthWindowLauncher = {
	/** 認証画面を開く。開けない場合は reject する */
	open(requestId: string): Promise<void>;
};

/** 認証画面のウィンドウの大きさ */
const WINDOW_SIZE = { width: 480, height: 720 } as const;

export const createAuthWindowLauncher = (
	deps: AuthWindowLauncherDependencies,
): AuthWindowLauncher => {
	/** windowId → 認証要求 ID */
	const opened = new Map<number, string>();

	deps.windows.onRemoved.addListener((windowId) => {
		const requestId = opened.get(windowId);
		if (requestId === undefined) return;
		opened.delete(windowId);
		deps.onClosed(requestId);
	});

	return {
		open: async (requestId) => {
			const created = await deps.windows.create({
				url: buildAuthPageUrl(deps.authPageUrl, requestId),
				type: 'popup',
				...WINDOW_SIZE,
				focused: true,
			});
			if (created?.id !== undefined) {
				opened.set(created.id, requestId);
			}
		},
	};
};
