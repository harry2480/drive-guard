// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import {
	LogDeletionPanel,
	type RequestLogDeletionAuthorization,
} from '@/src/components/log-deletion-panel';
import { AppError } from '@/src/errors/app-error';
import type {
	LogDeletionRequest,
	LogDeletionResult,
	LogDeletionService,
} from '@/src/operations/log-deletion';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

const scope = { accountId: 'extension-settings', resourceIds: ['settings:DELETE_LOGS'] };
const authorization = { grantId: 'grant-1', binding: { operation: 'DELETE_LOGS' } };

const deleted = (count: number): LogDeletionResult => ({
	status: 'deleted',
	range: { from: null, to: null },
	deletedCount: count,
	executedAt: '2026-06-01T00:00:00.000Z',
});

/** 認証許可がない要求には auth_required を返し、ある要求では削除するフェイク */
const fakeDeleter = (
	impl: (request: LogDeletionRequest) => Promise<LogDeletionResult> = (request) =>
		Promise.resolve(
			request.authorization === null ? { status: 'auth_required', scope } : deleted(4),
		),
) => {
	const deleteLogs = vi.fn<LogDeletionService['deleteLogs']>(impl);
	return { deleter: { deleteLogs }, deleteLogs };
};

const renderPanel = (
	props: Partial<Parameters<typeof LogDeletionPanel>[0]> & {
		deleter: Pick<LogDeletionService, 'deleteLogs'>;
	},
) =>
	render(
		<I18nProvider locale="ja">
			<LogDeletionPanel timeZone="Asia/Tokyo" {...props} />
		</I18nProvider>,
	);

const setDateTime = (label: string, value: string) => {
	fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

describe('ログの手動削除操作', () => {
	it('確認のうえ追加認証を要求し、得た認証許可で削除して一覧の再読み込みを促す', async () => {
		const user = userEvent.setup();
		const { deleter, deleteLogs } = fakeDeleter();
		const requestAuthorization = vi.fn<RequestLogDeletionAuthorization>(() =>
			Promise.resolve(authorization),
		);
		const onDeleted = vi.fn();
		renderPanel({ deleter, requestAuthorization, onDeleted });

		setDateTime('削除する期間の開始日時', '2026-05-01T00:00');
		setDateTime('削除する期間の終了日時', '2026-05-31T23:59');
		await user.click(screen.getByRole('button', { name: /ログを削除/ }));

		// 確認前は削除を要求しない
		expect(deleteLogs).not.toHaveBeenCalled();
		expect(
			screen.getByText('指定した期間のログを削除します。削除したログは元に戻せません。'),
		).toBeTruthy();
		await user.click(screen.getByRole('button', { name: /削除を実行/ }));

		expect(await screen.findByText('4 件のログを削除しました。')).toBeTruthy();
		const expectedRange = {
			from: new Date(2026, 4, 1, 0, 0, 0, 0).toISOString(),
			to: new Date(2026, 4, 31, 23, 59, 59, 999).toISOString(),
		};
		expect(deleteLogs.mock.calls.map(([request]) => request)).toEqual([
			{ range: expectedRange, authorization: null },
			{ range: expectedRange, authorization },
		]);
		expect(requestAuthorization).toHaveBeenCalledWith(scope);
		expect(onDeleted).toHaveBeenCalledTimes(1);
	});

	it('期間を指定しない場合はすべてのログを削除する旨を確認する', async () => {
		const user = userEvent.setup();
		const { deleter, deleteLogs } = fakeDeleter();
		renderPanel({ deleter, requestAuthorization: () => Promise.resolve(authorization) });

		await user.click(screen.getByRole('button', { name: /ログを削除/ }));
		expect(
			screen.getByText('すべてのログを削除します。削除したログは元に戻せません。'),
		).toBeTruthy();
		await user.click(screen.getByRole('button', { name: /削除を実行/ }));

		await screen.findByText('4 件のログを削除しました。');
		expect(deleteLogs.mock.calls[0]?.[0].range).toEqual({ from: null, to: null });
	});

	it('確認をキャンセルした場合は削除を要求しない', async () => {
		const user = userEvent.setup();
		const { deleter, deleteLogs } = fakeDeleter();
		renderPanel({ deleter });

		await user.click(screen.getByRole('button', { name: /ログを削除/ }));
		await user.click(screen.getByRole('button', { name: 'キャンセル' }));

		expect(deleteLogs).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: /ログを削除/ })).toBeTruthy();
	});

	it('開始日時が終了日時より後の場合は削除を要求しない', async () => {
		const user = userEvent.setup();
		const { deleter, deleteLogs } = fakeDeleter();
		renderPanel({ deleter });

		setDateTime('削除する期間の開始日時', '2026-05-02T00:00');
		setDateTime('削除する期間の終了日時', '2026-05-01T00:00');
		await user.click(screen.getByRole('button', { name: /ログを削除/ }));

		expect(screen.getByRole('alert').textContent).toContain('日時範囲が正しくありません');
		expect(screen.queryByRole('button', { name: /削除を実行/ })).toBeNull();
		expect(deleteLogs).not.toHaveBeenCalled();
	});

	it('追加認証の手段がない場合は、認証が必要で削除していないことを表示する', async () => {
		const user = userEvent.setup();
		const { deleter, deleteLogs } = fakeDeleter();
		const onDeleted = vi.fn();
		renderPanel({ deleter, onDeleted });

		await user.click(screen.getByRole('button', { name: /ログを削除/ }));
		await user.click(screen.getByRole('button', { name: /削除を実行/ }));

		expect(
			await screen.findByText('ログの削除には追加認証が必要です。ログは削除していません。'),
		).toBeTruthy();
		expect(deleteLogs).toHaveBeenCalledTimes(1);
		expect(onDeleted).not.toHaveBeenCalled();
	});

	it('追加認証を取り消した場合は削除しない', async () => {
		const user = userEvent.setup();
		const { deleter, deleteLogs } = fakeDeleter();
		renderPanel({ deleter, requestAuthorization: () => Promise.resolve(null) });

		await user.click(screen.getByRole('button', { name: /ログを削除/ }));
		await user.click(screen.getByRole('button', { name: /削除を実行/ }));

		expect(await screen.findByText(/追加認証が必要です/)).toBeTruthy();
		expect(deleteLogs).toHaveBeenCalledTimes(1);
	});

	it('拒否された場合はエラーコード付きで表示する', async () => {
		const user = userEvent.setup();
		const { deleter } = fakeDeleter((request) =>
			Promise.resolve(
				request.authorization === null
					? { status: 'auth_required', scope }
					: { status: 'rejected', errorCode: 'GRANT_EXPIRED' },
			),
		);
		renderPanel({ deleter, requestAuthorization: () => Promise.resolve(authorization) });

		await user.click(screen.getByRole('button', { name: /ログを削除/ }));
		await user.click(screen.getByRole('button', { name: /削除を実行/ }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('GRANT_EXPIRED');
		expect(alert.textContent).toContain('ログの削除を拒否しました');
	});

	it('削除に失敗した場合は STORAGE_WRITE_FAILED を表示する', async () => {
		const user = userEvent.setup();
		const { deleter } = fakeDeleter(() =>
			Promise.reject(new AppError('STORAGE_WRITE_FAILED', 'IndexedDB unavailable')),
		);
		renderPanel({ deleter });

		await user.click(screen.getByRole('button', { name: /ログを削除/ }));
		await user.click(screen.getByRole('button', { name: /削除を実行/ }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_WRITE_FAILED');
		expect(alert.textContent).toContain('ログを削除できませんでした');
	});
});
