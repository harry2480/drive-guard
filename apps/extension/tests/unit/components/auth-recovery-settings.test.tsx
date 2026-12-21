// @vitest-environment happy-dom
import { AuthRecoverySettings } from '@/src/components/auth-recovery-settings';
import { I18nProvider } from '@/src/components/i18n-provider';
import { AppError } from '@/src/errors/app-error';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createFakeAuthSettingsService,
	createFakeUiLogger,
} from '../helpers/fake-auth-settings-service';

/** テスト用のダミー値。実在のパスワードではない */
const NEXT = 'dummy-next-passphrase';

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const renderSettings = (service = createFakeAuthSettingsService()) => {
	const logger = createFakeUiLogger();
	render(
		<I18nProvider locale="ja">
			<AuthRecoverySettings service={service} logger={logger} />
		</I18nProvider>,
	);
	return { service, logger };
};

describe('認証設定・リカバリー', () => {
	it('状態を読み込んでから、認証設定とリカバリーの画面を表示する', async () => {
		renderSettings();
		expect(screen.getByRole('status').textContent).toBe('認証設定を読み込んでいます…');
		expect(await screen.findByRole('heading', { name: '認証設定' })).toBeTruthy();
		expect(screen.getByRole('heading', { name: 'リカバリー' })).toBeTruthy();
	});

	it('変更後に状態を読み直し、リカバリーコードの件数を更新する', async () => {
		const user = userEvent.setup();
		const service = createFakeAuthSettingsService();
		service.getStatus
			.mockResolvedValueOnce({ passwordRegistered: false, remainingRecoveryCodes: 0 })
			.mockResolvedValue({ passwordRegistered: true, remainingRecoveryCodes: 10 });
		renderSettings(service);

		// 認証設定の登録フォームはリカバリーの再登録フォームより前にある
		await screen.findByRole('heading', { name: '削除専用パスワードの登録' });
		const [newPassword] = screen.getAllByLabelText('新しいパスワード');
		const [confirmPassword] = screen.getAllByLabelText('新しいパスワード（確認）');
		if (newPassword === undefined || confirmPassword === undefined) throw new Error('入力欄がない');
		await user.type(newPassword, NEXT);
		await user.type(confirmPassword, NEXT);
		await user.click(screen.getByRole('button', { name: 'パスワードを登録' }));

		expect(await screen.findByText('未使用のリカバリーコード: 10 個')).toBeTruthy();
		expect(service.getStatus).toHaveBeenCalledTimes(2);
	});

	it('読み込めない場合は操作を表示せず、エラーコードと再読み込みを示す', async () => {
		const user = userEvent.setup();
		const service = createFakeAuthSettingsService();
		service.getStatus.mockRejectedValueOnce(new AppError('STORAGE_READ_FAILED', 'unavailable'));
		const { logger } = renderSettings(service);

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_READ_FAILED');
		expect(screen.queryByRole('heading', { name: '認証設定' })).toBeNull();
		expect(logger.log).toHaveBeenCalledWith(
			expect.objectContaining({ event: 'auth_settings.status_load_failed', result: 'FAILURE' }),
		);

		await user.click(screen.getByRole('button', { name: '再読み込み' }));
		expect(await screen.findByRole('heading', { name: '認証設定' })).toBeTruthy();
	});
});
