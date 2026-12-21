import { AppError } from '@/src/errors/app-error';
import {
	type ExtensionState,
	ExtensionStateSchema,
	type LocalSettings,
} from '@/src/schemas/local-settings';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';

/** chrome.storage.local で拡張機能の状態を保存しているキー（LocalSettings のキー） */
const EXTENSION_STATE_KEY = 'extensionState' satisfies keyof LocalSettings;

/**
 * Service Worker が保存した拡張機能の状態（要件 13.3）を読み込む。
 * 拡張機能ページは読み取りだけを行い、状態を変更しない。
 * 未保存・不正な値の場合は STORAGE_READ_FAILED で reject し、ACTIVE とみなさない（Fail Closed）。
 */
export const loadStoredExtensionState = async (
	storage: KeyValueStorage,
): Promise<ExtensionState> => {
	const raw = await storage.get([EXTENSION_STATE_KEY]);
	const parsed = ExtensionStateSchema.safeParse(raw[EXTENSION_STATE_KEY]);
	if (!parsed.success) {
		throw new AppError('STORAGE_READ_FAILED', 'Stored extension state is missing or invalid');
	}
	return parsed.data;
};
