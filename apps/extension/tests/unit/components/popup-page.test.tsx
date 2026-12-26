// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { PopupPage } from '@/src/components/popup-page';
import { AppError } from '@/src/errors/app-error';
import type { Locale } from '@/src/i18n/locale';
import type { Logger } from '@/src/logging/logger';
import type { ExtensionState } from '@/src/schemas/local-settings';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logEntry } from '../helpers/log-entry-fixture';

const createFakeLogger = () => ({ log: vi.fn<Logger['log']>().mockResolvedValue(logEntry(999)) });

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderPopup(
	loadState: () => Promise<ExtensionState>,
	{
		logger = createFakeLogger(),
		locale = 'ja',
		setupUrl,
	}: { logger?: Pick<Logger, 'log'>; locale?: Locale; setupUrl?: string } = {},
) {
	return render(
		<I18nProvider locale={locale}>
			<PopupPage
				loadState={loadState}
				logger={logger}
				dashboardUrl="chrome-extension://test/dashboard.html"
				settingsUrl="chrome-extension://test/options.html"
				selectionRegistration={{ load: vi.fn(), register: vi.fn() }}
				{...(setupUrl === undefined ? {} : { setupUrl })}
			/>
		</I18nProvider>,
	);
}

describe('拡張機能ポップアップ（UI-002）', () => {
	it('読み込み中であることを表示する', () => {
		renderPopup(() => new Promise(() => {}));
		expect(screen.getByText('状態を読み込んでいます…').closest('[role="status"]')).not.toBeNull();
	});

	it.each<[ExtensionState, string]>([
		['SETUP_REQUIRED', '初期設定が必要'],
		['INITIALIZING', '初期化中'],
		['ACTIVE', '保護中（ACTIVE）'],
		['DEGRADED', '一部機能に異常あり'],
		['ERROR', '重大な異常あり'],
	])('現在の状態 %s を文言と記号で表示する', async (state, label) => {
		const { container } = renderPopup(async () => state);
		expect(await screen.findByText(label)).toBeTruthy();
		expect(container.querySelector('[data-tone]')).not.toBeNull();
	});

	it('初期設定が未完了の場合だけ、初期セットアップへの導線を表示する（UI-001）', async () => {
		const setupUrl = 'chrome-extension://test/setup.html';
		renderPopup(async () => 'SETUP_REQUIRED', { setupUrl });
		const link = await screen.findByRole('link', { name: /初期セットアップを開く/ });
		expect(link.getAttribute('href')).toBe(setupUrl);
		cleanup();

		renderPopup(async () => 'ACTIVE', { setupUrl });
		await screen.findByText('保護中（ACTIVE）');
		expect(screen.queryByRole('link', { name: /初期セットアップを開く/ })).toBeNull();
	});

	it('ACTIVE がすべての操作経路の保護を意味しない旨を表示する', async () => {
		renderPopup(async () => 'ACTIVE');
		const note = await screen.findByTestId('active-note');
		expect(note.textContent).toContain('すべての操作経路が保護されていることを意味しません');
	});

	it('ダッシュボードと設定への導線を新しいタブで開くリンクとして表示する', async () => {
		renderPopup(async () => 'ACTIVE');
		const nav = await screen.findByRole('navigation', { name: '主要画面' });
		const dashboard = screen.getByRole('link', { name: /ダッシュボードを開く/ });
		const settings = screen.getByRole('link', { name: /設定・ログを開く/ });
		expect(nav.contains(dashboard)).toBe(true);
		expect(dashboard.getAttribute('href')).toBe('chrome-extension://test/dashboard.html');
		expect(dashboard.getAttribute('target')).toBe('_blank');
		expect(settings.getAttribute('href')).toBe('chrome-extension://test/options.html');
	});

	it('状態を読み込めない場合は保護が有効とみなさず、失敗を共通 Logger に記録する', async () => {
		const logger = createFakeLogger();
		renderPopup(
			async () => {
				throw new AppError('STORAGE_READ_FAILED', 'missing');
			},
			{ logger },
		);
		expect(await screen.findByText('状態を確認できません')).toBeTruthy();
		expect(screen.queryByText('保護中（ACTIVE）')).toBeNull();
		expect(logger.log).toHaveBeenCalledWith(
			expect.objectContaining({
				level: 'WARN',
				event: 'popup.state_load_failed',
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			}),
		);
	});

	it('記録に失敗した場合はコンソールに残す', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		const logger = { log: vi.fn<Logger['log']>().mockRejectedValue(new Error('log failed')) };
		renderPopup(
			async () => {
				throw new Error('boom');
			},
			{ logger },
		);
		await screen.findByText('状態を確認できません');
		await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());
	});

	it('英語表示に切り替えられる', async () => {
		renderPopup(async () => 'DEGRADED', { locale: 'en' });
		expect(await screen.findByText('Some features have problems')).toBeTruthy();
		expect(screen.getByRole('link', { name: /Open dashboard/ })).toBeTruthy();
	});
});
