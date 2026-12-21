import { describe, expect, it } from 'vitest';
import { LOCAL_SETTINGS_KEYS, LocalSettingsSchema } from '@/src/schemas/local-settings';
import { DEFAULT_LOCAL_SETTINGS } from '@/src/storage/settings-store';

describe('LocalSettingsSchema', () => {
	it('既定値を受け付ける', () => {
		expect(LocalSettingsSchema.parse(DEFAULT_LOCAL_SETTINGS)).toEqual(DEFAULT_LOCAL_SETTINGS);
	});

	it('要件 12.1 の chrome.storage.local の項目をキーに持つ', () => {
		expect(LOCAL_SETTINGS_KEYS).toEqual([
			'schemaVersion',
			'generalSettings',
			'protectionRevision',
			'setupStatus',
			'extensionState',
		]);
	});

	it.each([
		['スキーマバージョンが0', { schemaVersion: 0 }],
		['リビジョンが負数', { protectionRevision: -1 }],
		['リビジョンが小数', { protectionRevision: 1.5 }],
		['未知の拡張機能の状態', { extensionState: 'UNKNOWN' }],
		['未知のセットアップ状態', { setupStatus: 'DONE' }],
		['未知のテーマ', { generalSettings: { language: 'ja', theme: 'blue' } }],
	])('%s は受け付けない', (_label, patch) => {
		expect(LocalSettingsSchema.safeParse({ ...DEFAULT_LOCAL_SETTINGS, ...patch }).success).toBe(
			false,
		);
	});
});
