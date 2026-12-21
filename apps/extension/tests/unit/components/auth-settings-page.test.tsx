// @vitest-environment happy-dom
import { AuthSettingsPage } from '@/src/components/auth-settings-page';
import { I18nProvider } from '@/src/components/i18n-provider';
import { AppError } from '@/src/errors/app-error';
import type { Locale } from '@/src/i18n/locale';
import type { AuthSettingsStatus } from '@/src/operations/auth-settings-service';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createFakeAuthSettingsService,
	createFakeUiLogger,
	DUMMY_CODES,
} from '../helpers/fake-auth-settings-service';

/** テスト用のダミー値。実在のパスワードではない */
const CURRENT = 'dummy-current-passphrase';
const NEXT = 'dummy-next-passphrase';

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const renderPage = (status: AuthSettingsStatus, locale: Locale = 'ja') => {
	const service = createFakeAuthSettingsService();
	const logger = createFakeUiLogger();
	const onChanged = vi.fn();
	render(
		<I18nProvider locale={locale}>
			<AuthSettingsPage service={service} status={status} onChanged={onChanged} logger={logger} />
		</I18nProvider>,
	);
	return { service, logger, onChanged };
};

const UNREGISTERED = { passwordRegistered: false, remainingRecoveryCodes: 0 };
const REGISTERED = { passwordRegistered: true, remainingRecoveryCodes: 10 };

describe('認証設定画面（UI-008）', () => {
	it('パスキー（WebAuthn）は準備中として表示し、登録ボタンを無効にする', () => {
		renderPage(REGISTERED);
		expect(screen.getByText('準備中')).toBeTruthy();
		expect(
			(screen.getByRole('button', { name: 'パスキーを登録' }) as HTMLButtonElement).disabled,
		).toBe(true);
	});

	describe('未登録の場合', () => {
		it('パスワードを登録し、初期のリカバリーコードを発行時だけ表示する', async () => {
			const user = userEvent.setup();
			const { service, onChanged } = renderPage(UNREGISTERED);
			expect(screen.getByText('未登録')).toBeTruthy();
			expect(screen.queryByLabelText('現在のパスワード')).toBeNull();

			await user.type(screen.getByLabelText('新しいパスワード'), NEXT);
			await user.type(screen.getByLabelText('新しいパスワード（確認）'), NEXT);
			await user.click(screen.getByRole('button', { name: 'パスワードを登録' }));

			expect(service.registerPassword).toHaveBeenCalledWith({ newPassword: NEXT });
			expect(onChanged).toHaveBeenCalledTimes(1);
			const list = await screen.findByRole('list', { name: 'リカバリーコード（10 個）' });
			expect(list.textContent).toContain(DUMMY_CODES[0]);
			expect(document.activeElement?.textContent).toContain('リカバリーコードを控えてください');

			await user.click(screen.getByRole('button', { name: '控えたので閉じる' }));
			expect(screen.queryByText(DUMMY_CODES[0] ?? '')).toBeNull();
		});

		it('確認用のパスワードが一致しない場合は登録しない', async () => {
			const user = userEvent.setup();
			const { service } = renderPage(UNREGISTERED);
			await user.type(screen.getByLabelText('新しいパスワード'), NEXT);
			await user.type(screen.getByLabelText('新しいパスワード（確認）'), `${NEXT}x`);
			await user.click(screen.getByRole('button', { name: 'パスワードを登録' }));

			expect(service.registerPassword).not.toHaveBeenCalled();
			expect(screen.getByRole('alert').textContent).toContain('確認用のパスワードが一致しません');
		});

		it('条件を満たさないパスワードは理由を表示する', async () => {
			const user = userEvent.setup();
			const { service } = renderPage(UNREGISTERED);
			service.registerPassword.mockResolvedValue({
				ok: false,
				kind: 'invalid_password',
				reason: 'TOO_SHORT',
			});
			await user.type(screen.getByLabelText('新しいパスワード'), 'short');
			await user.type(screen.getByLabelText('新しいパスワード（確認）'), 'short');
			await user.click(screen.getByRole('button', { name: 'パスワードを登録' }));

			expect((await screen.findByRole('alert')).textContent).toContain('12 文字以上');
		});
	});

	describe('登録済みの場合（AC-035）', () => {
		const fillChangeForm = async (user: ReturnType<typeof userEvent.setup>) => {
			await user.type(screen.getByLabelText('現在のパスワード'), CURRENT);
			await user.type(screen.getByLabelText('新しいパスワード'), NEXT);
			await user.type(screen.getByLabelText('新しいパスワード（確認）'), NEXT);
			await user.click(screen.getByRole('button', { name: '認証してパスワードを変更' }));
		};

		it('現在のパスワードによる追加認証を経て変更する', async () => {
			const user = userEvent.setup();
			const { service, onChanged } = renderPage(REGISTERED);
			expect(screen.getByText('登録済み')).toBeTruthy();

			await fillChangeForm(user);

			expect(service.changePassword).toHaveBeenCalledWith({
				currentPassword: CURRENT,
				newPassword: NEXT,
			});
			expect((await screen.findByRole('status')).textContent).toContain(
				'削除専用パスワードを変更しました。',
			);
			expect(onChanged).toHaveBeenCalledTimes(1);
			expect((screen.getByLabelText('現在のパスワード') as HTMLInputElement).value).toBe('');
		});

		it('追加認証に失敗した場合はエラーコード付きで示し、変更していないことを伝える', async () => {
			const user = userEvent.setup();
			const { service, onChanged } = renderPage(REGISTERED);
			service.changePassword.mockResolvedValue({
				ok: false,
				kind: 'auth_failed',
				errorCode: 'AUTH_FAILED',
			});

			await fillChangeForm(user);

			const alert = await screen.findByRole('alert');
			expect(alert.textContent).toContain('AUTH_FAILED');
			expect(alert.textContent).toContain('変更していません');
			expect(onChanged).not.toHaveBeenCalled();
		});

		it('待機中は残り時間を表示する', async () => {
			const user = userEvent.setup();
			const { service } = renderPage(REGISTERED, 'en');
			service.changePassword.mockResolvedValue({
				ok: false,
				kind: 'rate_limited',
				errorCode: 'AUTH_RATE_LIMITED',
				retryAfterMs: 29_100,
			});
			await user.type(screen.getByLabelText('Current password'), CURRENT);
			await user.type(screen.getByLabelText('New password'), NEXT);
			await user.type(screen.getByLabelText('New password (confirm)'), NEXT);
			await user.click(screen.getByRole('button', { name: 'Verify and change password' }));

			const alert = await screen.findByRole('alert');
			expect(alert.textContent).toContain('AUTH_RATE_LIMITED');
			expect(alert.textContent).toContain('30 seconds');
		});

		it('想定外の失敗はエラーコードを表示し、入力値を含めずに記録する', async () => {
			const user = userEvent.setup();
			const { service, logger } = renderPage(REGISTERED);
			service.changePassword.mockRejectedValue(
				new AppError('STORAGE_WRITE_FAILED', 'IndexedDB unavailable'),
			);

			await fillChangeForm(user);

			expect((await screen.findByRole('alert')).textContent).toContain('STORAGE_WRITE_FAILED');
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({
					event: 'auth_settings.change_failed',
					result: 'FAILURE',
					errorCode: 'STORAGE_WRITE_FAILED',
				}),
			);
			const logged = JSON.stringify(logger.log.mock.calls);
			expect(logged).not.toContain(CURRENT);
			expect(logged).not.toContain(NEXT);
		});
	});
});
