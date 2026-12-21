// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { ProtectionSettingsTransferPanel } from '@/src/components/protection-settings-transfer-panel';
import { AppError } from '@/src/errors/app-error';
import type {
	ProtectionSettingsImportResult,
	ProtectionSettingsTransfer,
} from '@/src/operations/protection-settings-transfer';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
	// 失敗時の console.error 出力をテストログに出さない
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const exportFile = {
	fileName: 'drive-guard-protection-settings.json',
	blob: new Blob(['{}']),
	count: 2,
};

const SCOPE = { accountId: 'extension-settings', resourceIds: ['account-1:folder:folder-1'] };

const fakeTransfer = (...importResults: ProtectionSettingsImportResult[]) => {
	const importFromFile = vi.fn<ProtectionSettingsTransfer['importFromFile']>();
	for (const result of importResults) {
		importFromFile.mockResolvedValueOnce(result);
	}
	const exportToFile = vi.fn<ProtectionSettingsTransfer['exportToFile']>(() =>
		Promise.resolve(exportFile),
	);
	return { transfer: { exportToFile, importFromFile }, exportToFile, importFromFile };
};

const renderPanel = (props: Parameters<typeof ProtectionSettingsTransferPanel>[0]) =>
	render(
		<I18nProvider locale="ja">
			<ProtectionSettingsTransferPanel {...props} />
		</I18nProvider>,
	);

const chooseFile = async (user: ReturnType<typeof userEvent.setup>) => {
	const file = new File(['{}'], 'settings.json', { type: 'application/json' });
	await user.upload(screen.getByLabelText('インポートするファイル'), file);
	return file;
};

describe('保護設定のエクスポート', () => {
	it('エクスポートしたファイルを保存処理に渡し、件数を表示する', async () => {
		const user = userEvent.setup();
		const { transfer } = fakeTransfer();
		const save = vi.fn();
		renderPanel({ transfer, save });

		await user.click(screen.getByRole('button', { name: '保護設定をエクスポート' }));

		expect(save).toHaveBeenCalledWith(exportFile);
		expect(
			await screen.findByText(
				'2 件の保護対象を drive-guard-protection-settings.json に出力しました。',
			),
		).toBeTruthy();
		expect(screen.getByText(/パスワードハッシュ、リカバリーコード/)).toBeTruthy();
	});

	it('失敗した場合はエラーコード付きで表示する', async () => {
		const user = userEvent.setup();
		const { transfer, exportToFile } = fakeTransfer();
		exportToFile.mockRejectedValueOnce(new AppError('STORAGE_READ_FAILED', 'unavailable'));
		const save = vi.fn();
		renderPanel({ transfer, save });

		await user.click(screen.getByRole('button', { name: '保護設定をエクスポート' }));

		expect((await screen.findByRole('alert')).textContent).toContain('STORAGE_READ_FAILED');
		expect(save).not.toHaveBeenCalled();
	});
});

describe('保護設定のインポート', () => {
	it('ファイルを選ぶまでインポートできない', () => {
		const { transfer } = fakeTransfer();
		renderPanel({ transfer });
		expect((screen.getByRole('button', { name: 'インポート' }) as HTMLButtonElement).disabled).toBe(
			true,
		);
	});

	it('選んだファイルをインポートし、結果の件数を表示する', async () => {
		const user = userEvent.setup();
		const { transfer, importFromFile } = fakeTransfer({
			status: 'applied',
			summary: { added: 2, updated: 1, unchanged: 3, skipped: 0 },
		});
		renderPanel({ transfer });

		const file = await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		expect(importFromFile).toHaveBeenCalledWith(file, null);
		expect(
			await screen.findByText(
				'インポートしました（追加 2 件、保護範囲の変更 1 件、変更なし 3 件、競合のため未反映 0 件）。',
			),
		).toBeTruthy();
	});

	it('不正なファイルは拒否理由をエラーコード付きで表示する', async () => {
		const user = userEvent.setup();
		const { transfer } = fakeTransfer({
			status: 'invalid',
			errorCode: 'IMPORT_VALIDATION_FAILED',
			reason: 'unsupported_version',
		});
		renderPanel({ transfer });

		await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('IMPORT_VALIDATION_FAILED');
		expect(alert.textContent).toContain('対応していないスキーマバージョン');
	});

	it('保護を縮小するインポートは、認証手段がなければ適用せず追加認証が必要と表示する', async () => {
		const user = userEvent.setup();
		const { transfer, importFromFile } = fakeTransfer({
			status: 'auth_required',
			scope: SCOPE,
			weakenedCount: 1,
		});
		renderPanel({ transfer });

		await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('追加認証が必要です');
		expect(alert.textContent).toContain('1 件の保護対象の保護範囲を縮小する');
		expect(importFromFile).toHaveBeenCalledTimes(1);
	});

	it('追加認証で得た認証許可を付けて再度インポートする', async () => {
		const user = userEvent.setup();
		const { transfer, importFromFile } = fakeTransfer(
			{ status: 'auth_required', scope: SCOPE, weakenedCount: 1 },
			{ status: 'applied', summary: { added: 0, updated: 1, unchanged: 0, skipped: 0 } },
		);
		const authorization = { grantId: 'grant-1', binding: {} };
		const requestAuthorization = vi.fn(() => Promise.resolve(authorization));
		renderPanel({ transfer, requestAuthorization });

		const file = await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		expect(await screen.findByText(/保護範囲の変更 1 件/)).toBeTruthy();
		expect(requestAuthorization).toHaveBeenCalledWith(SCOPE);
		expect(importFromFile).toHaveBeenLastCalledWith(file, authorization);
	});

	it('追加認証をキャンセルした場合は適用しなかったことを表示する', async () => {
		const user = userEvent.setup();
		const { transfer, importFromFile } = fakeTransfer({
			status: 'auth_required',
			scope: SCOPE,
			weakenedCount: 1,
		});
		renderPanel({ transfer, requestAuthorization: () => Promise.resolve(null) });

		await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('AUTH_CANCELLED');
		expect(alert.textContent).toContain('保護設定は変更していません');
		expect(importFromFile).toHaveBeenCalledTimes(1);
	});

	it('認証許可が一致せず拒否された場合はエラーコードを表示する', async () => {
		const user = userEvent.setup();
		const { transfer } = fakeTransfer({ status: 'rejected', errorCode: 'GRANT_MISMATCH' });
		renderPanel({ transfer });

		await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		expect((await screen.findByRole('alert')).textContent).toContain('GRANT_MISMATCH');
	});

	it('適用中に失敗した場合は一部反映の可能性を伝える', async () => {
		const user = userEvent.setup();
		const { transfer, importFromFile } = fakeTransfer();
		importFromFile.mockRejectedValueOnce(new AppError('STORAGE_WRITE_FAILED', 'quota'));
		renderPanel({ transfer });

		await chooseFile(user);
		await user.click(screen.getByRole('button', { name: 'インポート' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_WRITE_FAILED');
		expect(alert.textContent).toContain('一部だけが反映されている可能性');
	});
});
