// @vitest-environment happy-dom
import { ExtensionPage } from '@/src/components/extension-page';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeMatchMedia } from '../helpers/fake-match-media';

beforeEach(() => {
	installFakeMatchMedia(false);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('ExtensionPage', () => {
	it('一般設定の言語で見出しと文書タイトルを表示する', async () => {
		render(
			<ExtensionPage
				store={createInMemoryGeneralSettingsStore({ language: 'en', theme: 'system' })}
				titleKey="page.auth.title"
			>
				<p>本文</p>
			</ExtensionPage>,
		);
		expect(
			await screen.findByRole('heading', { level: 1, name: 'Additional authentication' }),
		).toBeTruthy();
		expect(document.title).toBe('Google Drive Guard - Additional authentication');
		expect(screen.getByRole('main').textContent).toContain('本文');
	});
});
