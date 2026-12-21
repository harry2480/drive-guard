// @vitest-environment happy-dom
import { GeneralSettingsPage } from '@/src/components/general-settings-page';
import { GeneralSettingsProvider } from '@/src/components/general-settings-provider';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import type { GeneralSettingsStore } from '@/src/types/general-settings';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeMatchMedia } from '../helpers/fake-match-media';

beforeEach(() => {
	installFakeMatchMedia(false);
	// 失敗時の console.error 出力をテストログに出さない
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	document.documentElement.classList.remove('dark');
});

function renderPage(store: GeneralSettingsStore, uiLanguage = 'ja-JP') {
	return render(
		<GeneralSettingsProvider store={store} uiLanguage={uiLanguage}>
			<GeneralSettingsPage />
		</GeneralSettingsProvider>,
	);
}

describe('一般設定画面（UI-015）', () => {
	it('保存済みの設定を読み込んで表示する', async () => {
		renderPage(createInMemoryGeneralSettingsStore({ language: 'en', theme: 'dark' }));
		expect(await screen.findByRole('heading', { name: 'General settings' })).toBeTruthy();
		const language = screen.getByRole('combobox', { name: 'Display language' });
		expect((language as HTMLSelectElement).value).toBe('en');
		await vi.waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true));
	});

	it('言語を変更すると保存され、画面の文言が切り替わる（AC-080）', async () => {
		const user = userEvent.setup();
		const store = createInMemoryGeneralSettingsStore();
		renderPage(store);
		const language = await screen.findByRole('combobox', { name: '表示言語' });
		await vi.waitFor(() => expect((language as HTMLSelectElement).disabled).toBe(false));

		await user.selectOptions(language, 'en');

		expect(await screen.findByRole('heading', { name: 'General settings' })).toBeTruthy();
		expect(screen.getByRole('status').textContent).toBe('Settings saved.');
		expect(await store.load()).toEqual({ language: 'en', theme: 'system' });
		await vi.waitFor(() => expect(document.documentElement.lang).toBe('en'));
	});

	it('テーマを変更すると保存され、ダークモードが適用される', async () => {
		const user = userEvent.setup();
		const store = createInMemoryGeneralSettingsStore();
		renderPage(store);
		const theme = await screen.findByRole('combobox', { name: 'テーマ' });
		await vi.waitFor(() => expect((theme as HTMLSelectElement).disabled).toBe(false));

		await user.selectOptions(theme, 'dark');

		await vi.waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true));
		expect(await store.load()).toEqual({ language: 'system', theme: 'dark' });
	});

	it('保存に失敗した場合はエラーコードと説明を表示し、設定を変更しない', async () => {
		const user = userEvent.setup();
		const store: GeneralSettingsStore = {
			load: async () => ({ language: 'ja', theme: 'system' }),
			save: async () => {
				throw new Error('quota exceeded');
			},
		};
		renderPage(store);
		const language = await screen.findByRole('combobox', { name: '表示言語' });
		await vi.waitFor(() => expect((language as HTMLSelectElement).disabled).toBe(false));

		await user.selectOptions(language, 'en');

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_WRITE_FAILED');
		expect(alert.textContent).toContain('保存データの書き込みに失敗しました。');
		expect(alert.textContent).toContain('変更は反映されていません。');
		expect((language as HTMLSelectElement).value).toBe('ja');
		expect(console.error).toHaveBeenCalled();
	});

	it('読み込みに失敗した場合はエラーを表示し、既定の設定で操作できる', async () => {
		const store: GeneralSettingsStore = {
			load: async () => {
				throw new Error('read failed');
			},
			save: async () => {},
		};
		renderPage(store, 'en-US');
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_READ_FAILED');
		expect(alert.textContent).toContain('Failed to read saved data.');
		const language = screen.getByRole('combobox', { name: 'Display language' });
		expect((language as HTMLSelectElement).value).toBe('system');
		expect((language as HTMLSelectElement).disabled).toBe(false);
	});

	it('読み込み中は選択欄を無効にし、読み込み中であることを通知する', () => {
		const store: GeneralSettingsStore = {
			load: () => new Promise(() => {}),
			save: async () => {},
		};
		renderPage(store);
		expect(screen.getByRole('status').textContent).toBe('設定を読み込んでいます…');
		expect((screen.getByRole('combobox', { name: '表示言語' }) as HTMLSelectElement).disabled).toBe(
			true,
		);
	});
});
