import { vi } from 'vitest';

/** OS のダークモード設定を模した matchMedia。setDark で変更イベントを発火する */
export function installFakeMatchMedia(initialDark: boolean) {
	let dark = initialDark;
	const listeners = new Set<() => void>();
	vi.stubGlobal('matchMedia', (query: string) => ({
		get matches() {
			return query === '(prefers-color-scheme: dark)' && dark;
		},
		media: query,
		addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
		removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
	}));
	return {
		setDark(next: boolean) {
			dark = next;
			for (const listener of listeners) listener();
		},
	};
}
