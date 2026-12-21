import { browser } from 'wxt/browser';

/**
 * chrome.storage.local の薄いラッパー。単体テストではフェイクに差し替える。
 * 読み書きに失敗した場合は reject する。
 */
export type KeyValueStorage = {
	get(keys: readonly string[]): Promise<Record<string, unknown>>;
	/** 保存されている全てのキーと値を返す */
	getAll(): Promise<Record<string, unknown>>;
	set(items: Readonly<Record<string, unknown>>): Promise<void>;
	remove(keys: readonly string[]): Promise<void>;
};

export function createChromeLocalStorage(): KeyValueStorage {
	const area = browser.storage.local;
	return {
		get: (keys) => area.get([...keys]),
		getAll: () => area.get(null),
		set: (items) => area.set({ ...items }),
		remove: (keys) => area.remove([...keys]),
	};
}
