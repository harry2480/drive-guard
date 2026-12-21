import type { SettingsStore } from '@/src/storage/settings-store';
import type { GeneralSettingsStore } from '@/src/types/general-settings';

/**
 * 設定ストア（chrome.storage.local）に保存する一般設定の保存先。
 * 画面が依存する GeneralSettingsStore を満たし、メモリ上の暫定ストアと差し替えられる。
 */
export function createPersistentGeneralSettingsStore(
	settingsStore: SettingsStore,
): GeneralSettingsStore {
	return {
		load: () => settingsStore.loadGeneralSettings(),
		save: (settings) => settingsStore.saveGeneralSettings(settings),
	};
}
