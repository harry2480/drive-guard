import {
	DEFAULT_GENERAL_SETTINGS,
	type GeneralSettings,
	type GeneralSettingsStore,
} from '@/src/types/general-settings';

/**
 * メモリ上だけに一般設定を保持するストア。
 * 設定ストア（#29）が実装されるまでの暫定実装で、ページを閉じると設定は既定値に戻る。
 */
export function createInMemoryGeneralSettingsStore(
	initial: GeneralSettings = DEFAULT_GENERAL_SETTINGS,
): GeneralSettingsStore {
	let current: GeneralSettings = { ...initial };
	return {
		load: async () => ({ ...current }),
		save: async (settings) => {
			current = { ...settings };
		},
	};
}
