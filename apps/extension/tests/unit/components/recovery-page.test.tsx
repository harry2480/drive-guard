// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { RecoveryPage } from '@/src/components/recovery-page';
import type { AuthSettingsStatus } from '@/src/operations/auth-settings-service';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createFakeAuthSettingsService,
	createFakeUiLogger,
	DUMMY_CODES,
} from '../helpers/fake-auth-settings-service';

/** テスト用のダミー値。実在のパスワード・リカバリーコードではない */
const CURRENT = 'dummy-current-passphrase';
const NEXT = 'dummy-next-passphrase';
const CODE = 'TEST0-DUMMY-00000';

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const renderPage = (status: AuthSettingsStatus) => {
	const service = createFakeAuthSettingsService();
	const onChanged = vi.fn();
	render(
		<I18nProvider locale="ja">
			<RecoveryPage
				service={service}
				status={status}
				onChanged={onChanged}
				logger={createFakeUiLogger()}
			/>
		</I18nProvider>,
	);
	return { service, onChanged };
};

const REGISTERED = { passwordRegistered: true, remainingRecoveryCodes: 7 };

describe('リカバリー画面（UI-009）', () => {
	it('未使用のコード数と、削除の許可には使えないことを表示する', () => {
		renderPage(REGISTERED);
		expect(screen.getByText('未使用のリカバリーコード: 7 個')).toBeTruthy();
		expect(screen.getByText(/削除の許可には使えません/)).toBeTruthy();
	});

	describe('再発行', () => {
		const reissue = async (user: ReturnType<typeof userEvent.setup>) => {
			const form = screen.getByRole('form', { name: 'リカバリーコードの再発行' });
			const field = form.querySelector('input');
			if (field === null) throw new Error('入力欄がない');
			await user.type(field, CURRENT);
			await user.click(screen.getByRole('button', { name: '認証して再発行' }));
		};

		it('追加認証を経て再発行し、新しいコードを発行時だけ表示する', async () => {
			const user = userEvent.setup();
			const { service, onChanged } = renderPage(REGISTERED);

			await reissue(user);

			expect(service.reissueRecoveryCodes).toHaveBeenCalledWith({ currentPassword: CURRENT });
			expect((await screen.findByRole('list')).textContent).toContain(DUMMY_CODES[9]);
			expect(screen.getByRole('status').textContent).toContain(
				'古いコード 10 個は使えなくなりました',
			);
			expect(onChanged).toHaveBeenCalledTimes(1);

			await user.click(screen.getByRole('button', { name: '控えたので閉じる' }));
			expect(screen.queryByRole('list')).toBeNull();
			expect(screen.getByRole('form', { name: 'リカバリーコードの再発行' })).toBeTruthy();
		});

		it('追加認証に失敗した場合は再発行せず、コードを表示しない', async () => {
			const user = userEvent.setup();
			const { service, onChanged } = renderPage(REGISTERED);
			service.reissueRecoveryCodes.mockResolvedValue({
				ok: false,
				kind: 'auth_failed',
				errorCode: 'AUTH_FAILED',
			});

			await reissue(user);

			expect((await screen.findByRole('alert')).textContent).toContain('AUTH_FAILED');
			expect(screen.queryByRole('list')).toBeNull();
			expect(onChanged).not.toHaveBeenCalled();
		});

		it('パスワードが未登録の場合は再発行の操作を表示しない', () => {
			renderPage({ passwordRegistered: false, remainingRecoveryCodes: 0 });
			expect(screen.queryByRole('form', { name: 'リカバリーコードの再発行' })).toBeNull();
		});
	});

	describe('リカバリーコードによる再登録', () => {
		const reenroll = async (user: ReturnType<typeof userEvent.setup>, confirm = NEXT) => {
			await user.type(screen.getByLabelText('リカバリーコード'), CODE);
			await user.type(screen.getByLabelText('新しいパスワード'), NEXT);
			await user.type(screen.getByLabelText('新しいパスワード（確認）'), confirm);
			await user.click(screen.getByRole('button', { name: 'パスワードを再登録' }));
		};

		it('コードと新しいパスワードで再登録できる（AC-032）', async () => {
			const user = userEvent.setup();
			const { service, onChanged } = renderPage(REGISTERED);

			await reenroll(user);

			expect(service.reenrollWithRecoveryCode).toHaveBeenCalledWith({
				recoveryCode: CODE,
				newPassword: NEXT,
			});
			expect((await screen.findByRole('status')).textContent).toContain('残り 9 個');
			expect(onChanged).toHaveBeenCalledTimes(1);
			expect((screen.getByLabelText('リカバリーコード') as HTMLInputElement).value).toBe('');
		});

		it('使用済みのコードは拒否された理由を表示する（AC-033）', async () => {
			const user = userEvent.setup();
			const { service } = renderPage(REGISTERED);
			service.reenrollWithRecoveryCode.mockResolvedValue({
				ok: false,
				kind: 'rejected',
				errorCode: 'RECOVERY_CODE_CONSUMED',
			});

			await reenroll(user);

			const alert = await screen.findByRole('alert');
			expect(alert.textContent).toContain('RECOVERY_CODE_CONSUMED');
			expect(alert.textContent).toContain('使用済み');
		});

		it('確認用のパスワードが一致しない場合はコードを使わない', async () => {
			const user = userEvent.setup();
			const { service } = renderPage(REGISTERED);

			await reenroll(user, `${NEXT}x`);

			expect(service.reenrollWithRecoveryCode).not.toHaveBeenCalled();
			expect(screen.getByRole('alert').textContent).toContain('確認用のパスワードが一致しません');
		});
	});
});
