// @vitest-environment happy-dom
import { AuthRequestPage } from '@/src/components/auth-request-page';
import { MAX_LISTED_TARGETS } from '@/src/components/auth-request-details';
import { I18nProvider } from '@/src/components/i18n-provider';
import type { Locale } from '@/src/i18n/locale';
import type { Logger } from '@/src/logging/logger';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authRequestView, createFakeAuthRequestGateway } from '../helpers/auth-request-fixture';
import { logEntry } from '../helpers/log-entry-fixture';

type LogFn = Pick<Logger, 'log'>;

/** テスト用の値。実在のパスワードではない */
const TEST_PASSWORD = 'test-password-value';

const createFakeLogger = () => ({ log: vi.fn<LogFn['log']>().mockResolvedValue(logEntry(1)) });

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function renderPage({
	gateway = createFakeAuthRequestGateway(),
	logger = createFakeLogger(),
	onClose = vi.fn(),
	locale = 'ja',
}: {
	gateway?: ReturnType<typeof createFakeAuthRequestGateway>;
	logger?: ReturnType<typeof createFakeLogger>;
	onClose?: () => void;
	locale?: Locale;
} = {}) {
	render(
		<I18nProvider locale={locale}>
			<AuthRequestPage gateway={gateway} logger={logger} onClose={onClose} />
		</I18nProvider>,
	);
	return { gateway, logger, onClose };
}

const passwordInput = () => screen.findByLabelText('削除専用パスワード', { selector: 'input' });

/** 定義リストから、見出しに対応する値の要素を取り出す */
function detail(label: string): HTMLElement {
	const term = screen.getByText(label, { selector: 'dt' });
	const value = term.nextElementSibling;
	if (!(value instanceof HTMLElement)) throw new Error(`${label} の値がありません`);
	return value;
}

const loggedText = (logger: ReturnType<typeof createFakeLogger>) =>
	JSON.stringify(logger.log.mock.calls);

describe('追加認証画面（UI-007）', () => {
	describe('表示項目（FR-012・FR-007）', () => {
		it('操作種別・対象・件数・アカウント・ドライブ・適用ルール・認証方式・影響・キャンセルを表示する', async () => {
			renderPage();
			await passwordInput();

			expect(detail('操作種別').textContent).toBe('ゴミ箱に移動');
			const targets = within(detail('対象リソース')).getAllByRole('listitem');
			expect(targets.map((target) => target.textContent)).toEqual([
				'プロジェクト資料🔒保護対象',
				'メモ.txt',
			]);
			expect(detail('対象リソース数').textContent).toBe('2 件');
			expect(detail('保護対象数').textContent).toBe('1 件');
			expect(detail('Google アカウント').textContent).toBe('user@example.com');
			expect(detail('所属ドライブ').textContent).toBe('マイドライブ');
			expect(detail('適用される保護ルール').textContent).toBe(
				'契約書.pdf（配下にある保護対象・このリソースのみ）',
			);
			expect(detail('認証方式').textContent).toBe('削除専用パスワード');
			const impact = detail('操作による影響');
			expect(impact.textContent).toContain('対象をゴミ箱に移動します。');
			expect(within(impact).getByText('間接的に影響を受ける保護対象')).toBeTruthy();
			expect(within(impact).getByText('契約書.pdf')).toBeTruthy();
			expect(screen.getByRole('button', { name: 'キャンセル' })).toBeTruthy();
		});

		it('拡張機能ページ自身にパスワード入力欄を持ち、パスワードとして入力させる', async () => {
			renderPage();
			const input = await passwordInput();
			expect(input.getAttribute('type')).toBe('password');
		});

		it('ゴミ箱への移動では復元困難の警告を表示しない', async () => {
			renderPage();
			await passwordInput();
			expect(screen.queryByRole('note')).toBeNull();
		});

		it.each(['PERMANENT_DELETE', 'EMPTY_TRASH'] as const)(
			'%s では復元が困難になる旨を明示する',
			async (operation) => {
				renderPage({
					gateway: createFakeAuthRequestGateway({
						load: () => Promise.resolve(authRequestView({ operation })),
					}),
				});
				await passwordInput();
				expect(screen.getByRole('note').textContent).toContain('復元が困難になります');
			},
		);

		it('共有ドライブ名を表示し、メールアドレスが無い場合はアカウント ID を表示する', async () => {
			renderPage({
				gateway: createFakeAuthRequestGateway({
					load: () =>
						Promise.resolve(
							authRequestView({
								account: { accountId: 'account-1', email: null },
								drive: { kind: 'SHARED_DRIVE', name: 'チーム共有' },
							}),
						),
				}),
			});
			await passwordInput();
			expect(detail('所属ドライブ').textContent).toBe('共有ドライブ「チーム共有」');
			expect(detail('Google アカウント').textContent).toBe('account-1');
		});

		it(`対象が ${MAX_LISTED_TARGETS} 件を超える場合は残りを件数で示す`, async () => {
			const targets = Array.from({ length: MAX_LISTED_TARGETS + 3 }, (_, index) => ({
				resourceId: `file-${index}`,
				name: `ファイル${index}`,
				resourceType: 'file' as const,
				protected: true,
				possiblyProtected: false,
			}));
			renderPage({
				gateway: createFakeAuthRequestGateway({
					load: () =>
						Promise.resolve(
							authRequestView({
								targets,
								totalCount: targets.length,
								protectedCount: targets.length,
							}),
						),
				}),
			});
			await passwordInput();
			const value = detail('対象リソース');
			expect(within(value).getAllByRole('listitem')).toHaveLength(MAX_LISTED_TARGETS);
			expect(value.textContent).toContain('ほか 3 件');
			expect(detail('対象リソース数').textContent).toBe(`${MAX_LISTED_TARGETS + 3} 件`);
		});

		it('所属フォルダを読み取れない画面からの削除では、認証を求める理由と保護対象の可能性を示す（要件 10.4）', async () => {
			renderPage({
				gateway: createFakeAuthRequestGateway({
					load: () =>
						Promise.resolve(
							authRequestView({
								totalCount: 1,
								protectedCount: 0,
								possiblyProtectedCount: 1,
								targets: [
									{
										resourceId: 'file-1',
										name: 'メモ.txt',
										resourceType: 'file',
										protected: false,
										possiblyProtected: true,
									},
								],
								rules: [],
								affectedProtectedResources: [],
							}),
						),
				}),
			});
			await passwordInput();

			expect(screen.getByRole('note').textContent).toContain(
				'この画面では所属フォルダを確認できないため、保護対象を含む可能性があります',
			);
			const targets = within(detail('対象リソース')).getAllByRole('listitem');
			expect(targets.map((target) => target.textContent)).toEqual(['メモ.txt?保護対象の可能性']);
			expect(detail('保護対象数').textContent).toBe('0 件');
			expect(detail('保護対象の可能性がある数').textContent).toBe('1 件');
			expect(detail('適用される保護ルール').textContent).toBe(
				'所属フォルダを確認できないため特定できません',
			);
		});

		it('所属フォルダを読み取れる画面では理由の注記を表示しない', async () => {
			renderPage();
			await passwordInput();

			expect(screen.queryByText(/所属フォルダを確認できない/)).toBeNull();
			expect(screen.queryByText('保護対象の可能性がある数', { selector: 'dt' })).toBeNull();
		});

		it('英語表示に切り替えられる', async () => {
			renderPage({ locale: 'en' });
			await screen.findByLabelText('Deletion password', { selector: 'input' });
			expect(detail('Operation').textContent).toBe('Move to trash');
			expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
		});
	});

	describe('認証', () => {
		it('Enter キーで認証し、成功したら認証完了を示して画面を閉じる', async () => {
			const user = userEvent.setup();
			const { gateway, onClose, logger } = renderPage();
			await user.type(await passwordInput(), `${TEST_PASSWORD}{Enter}`);

			expect(gateway.submitPassword).toHaveBeenCalledWith(TEST_PASSWORD);
			const status = await screen.findByRole('status');
			expect(status.textContent).toContain('認証しました');
			expect(onClose).toHaveBeenCalledTimes(1);
			expect(loggedText(logger)).not.toContain(TEST_PASSWORD);
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_submitted', result: 'SUCCESS' }),
			);
		});

		it('パスワードが空の場合は送信せずに入力を促す', async () => {
			const user = userEvent.setup();
			const { gateway } = renderPage();
			await passwordInput();
			await user.click(screen.getByRole('button', { name: '認証して操作を許可' }));
			expect(gateway.submitPassword).not.toHaveBeenCalled();
			expect(screen.getByRole('alert').textContent).toContain('パスワードを入力してください');
		});

		it('不一致の場合は入力を消してエラーを通知し、入力欄にフォーカスを戻す', async () => {
			const user = userEvent.setup();
			const { onClose, logger } = renderPage({
				gateway: createFakeAuthRequestGateway({
					submitPassword: () => Promise.resolve({ status: 'FAILED', reason: 'MISMATCH' }),
				}),
			});
			const input = await passwordInput();
			await user.type(input, `${TEST_PASSWORD}{Enter}`);

			expect((await screen.findByRole('alert')).textContent).toContain('パスワードが一致しません');
			expect((input as HTMLInputElement).value).toBe('');
			await waitFor(() => expect(document.activeElement).toBe(input));
			expect(input.getAttribute('aria-invalid')).toBe('true');
			expect(onClose).not.toHaveBeenCalled();
			expect(loggedText(logger)).not.toContain(TEST_PASSWORD);
		});

		it('パスワードが未登録の場合は登録を促す', async () => {
			const user = userEvent.setup();
			renderPage({
				gateway: createFakeAuthRequestGateway({
					submitPassword: () => Promise.resolve({ status: 'FAILED', reason: 'NOT_REGISTERED' }),
				}),
			});
			await user.type(await passwordInput(), `${TEST_PASSWORD}{Enter}`);
			expect((await screen.findByRole('alert')).textContent).toContain('登録されていない');
		});

		it('待機中（RATE_LIMITED）は待機時間が過ぎるまで認証できない（FR-016）', async () => {
			vi.useFakeTimers({ shouldAdvanceTime: true });
			const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
			const { gateway } = renderPage({
				gateway: createFakeAuthRequestGateway({
					submitPassword: () => Promise.resolve({ status: 'RATE_LIMITED', retryAfterMs: 30_500 }),
				}),
			});
			const input = await passwordInput();
			await user.type(input, `${TEST_PASSWORD}{Enter}`);

			expect((await screen.findByRole('alert')).textContent).toContain('約 31 秒間');
			const submit = screen.getByRole('button', { name: '認証して操作を許可' });
			expect(submit.hasAttribute('disabled')).toBe(true);
			expect(input.hasAttribute('disabled')).toBe(true);

			act(() => {
				vi.advanceTimersByTime(31_000);
			});
			await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
			expect(gateway.submitPassword).toHaveBeenCalledTimes(1);
		});

		it('認証要求が無効になった場合は操作を許可せず、やり直しを促す', async () => {
			const user = userEvent.setup();
			const { onClose } = renderPage({
				gateway: createFakeAuthRequestGateway({
					submitPassword: () => Promise.resolve({ status: 'EXPIRED' }),
				}),
			});
			await user.type(await passwordInput(), `${TEST_PASSWORD}{Enter}`);
			const status = await screen.findByRole('status');
			expect(status.textContent).toContain('無効になった');
			await waitFor(() => expect(document.activeElement).toBe(status));
			expect(screen.queryByLabelText('削除専用パスワード', { selector: 'input' })).toBeNull();
			expect(onClose).not.toHaveBeenCalled();
		});

		it('認証処理が失敗した場合はエラーコードを併記し、操作を許可しない（Fail Closed）', async () => {
			const user = userEvent.setup();
			const { onClose, logger } = renderPage({
				gateway: createFakeAuthRequestGateway({
					submitPassword: () => Promise.reject(new Error('通信に失敗しました')),
				}),
			});
			await user.type(await passwordInput(), `${TEST_PASSWORD}{Enter}`);
			const alert = await screen.findByRole('alert');
			expect(alert.textContent).toContain('AUTH_VERIFICATION_FAILED');
			expect(alert.textContent).toContain('操作は許可していません');
			expect(onClose).not.toHaveBeenCalled();
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_submit_failed', result: 'FAILURE' }),
			);
			expect(loggedText(logger)).not.toContain(TEST_PASSWORD);
		});

		it('不正な認証結果は成功として扱わない（Fail Closed）', async () => {
			const user = userEvent.setup();
			const { onClose, logger } = renderPage({
				gateway: createFakeAuthRequestGateway({
					submitPassword: () => Promise.resolve({ status: 'AUTHORIZED', grantId: 'unexpected' }),
				}),
			});
			await user.type(await passwordInput(), `${TEST_PASSWORD}{Enter}`);
			expect((await screen.findByRole('alert')).textContent).toContain('AUTH_VERIFICATION_FAILED');
			expect(onClose).not.toHaveBeenCalled();
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_submit_invalid' }),
			);
		});
	});

	describe('認証要求の読み込み', () => {
		it('取得に失敗した場合はエラーを表示し、キャンセルだけを受け付ける', async () => {
			const { logger } = renderPage({
				gateway: createFakeAuthRequestGateway({
					load: () => Promise.reject(new Error('取得できません')),
				}),
			});
			const alert = await screen.findByRole('alert');
			expect(alert.textContent).toContain('認証要求を読み込めなかった');
			expect(within(alert).getByRole('button', { name: 'キャンセル' })).toBeTruthy();
			expect(screen.queryByLabelText('削除専用パスワード', { selector: 'input' })).toBeNull();
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_load_failed', result: 'FAILURE' }),
			);
		});

		it('件数と対象一覧が食い違う認証要求は表示しない（Fail Closed）', async () => {
			const { logger } = renderPage({
				gateway: createFakeAuthRequestGateway({
					load: () => Promise.resolve(authRequestView({ totalCount: 5 })),
				}),
			});
			expect((await screen.findByRole('alert')).textContent).toContain(
				'認証要求を読み込めなかった',
			);
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_load_invalid' }),
			);
		});
	});

	describe('キャンセル（AC-021・AC-038）', () => {
		it('キャンセルボタンで認証要求をキャンセルし、画面を閉じる', async () => {
			const user = userEvent.setup();
			const { gateway, onClose, logger } = renderPage();
			await passwordInput();
			await user.click(screen.getByRole('button', { name: 'キャンセル' }));

			expect(gateway.cancel).toHaveBeenCalledWith('USER_CANCELLED');
			expect((await screen.findByRole('status')).textContent).toContain('キャンセルしました');
			await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
			expect(gateway.submitPassword).not.toHaveBeenCalled();
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_cancelled', result: 'CANCELLED' }),
			);
		});

		it('キャンセルの通知に失敗しても記録したうえで画面を閉じる', async () => {
			const user = userEvent.setup();
			const { onClose, logger } = renderPage({
				gateway: createFakeAuthRequestGateway({
					cancel: () => Promise.reject(new Error('通知できません')),
				}),
			});
			await passwordInput();
			await user.click(screen.getByRole('button', { name: 'キャンセル' }));
			await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({ event: 'auth.screen_cancel_failed', result: 'FAILURE' }),
			);
		});

		it('Esc キーでキャンセルできる', async () => {
			const user = userEvent.setup();
			const { gateway } = renderPage();
			await passwordInput();
			await user.keyboard('{Escape}');
			expect(gateway.cancel).toHaveBeenCalledWith('USER_CANCELLED');
		});

		it('画面を閉じるとキャンセルとして扱う', async () => {
			const { gateway, onClose } = renderPage();
			await passwordInput();
			fireEvent(window, new Event('pagehide'));
			expect(gateway.cancel).toHaveBeenCalledWith('WINDOW_CLOSED');
			expect(gateway.cancel).toHaveBeenCalledTimes(1);
			expect(onClose).not.toHaveBeenCalled();
		});

		it('読み込み中に画面を閉じてもキャンセルとして扱う', async () => {
			const { gateway } = renderPage({
				gateway: createFakeAuthRequestGateway({ load: () => new Promise(() => {}) }),
			});
			expect((await screen.findByRole('status')).textContent).toContain('読み込んでいます');
			fireEvent(window, new Event('pagehide'));
			expect(gateway.cancel).toHaveBeenCalledWith('WINDOW_CLOSED');
		});

		it('認証に成功した後に画面が閉じてもキャンセルを送らない', async () => {
			const user = userEvent.setup();
			const { gateway } = renderPage();
			await user.type(await passwordInput(), `${TEST_PASSWORD}{Enter}`);
			await screen.findByRole('status');
			fireEvent(window, new Event('pagehide'));
			expect(gateway.cancel).not.toHaveBeenCalled();
		});
	});

	describe('フォーカス管理とキーボード操作', () => {
		it('表示したらパスワード入力欄にフォーカスし、Tab で認証・キャンセルへ移動できる', async () => {
			const user = userEvent.setup();
			renderPage();
			const input = await passwordInput();
			await waitFor(() => expect(document.activeElement).toBe(input));

			await user.tab();
			expect(document.activeElement).toBe(
				screen.getByRole('button', { name: '認証して操作を許可' }),
			);
			await user.tab();
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'キャンセル' }));
		});

		it('入力欄は説明文とエラー表示に関連付けられている', async () => {
			renderPage();
			const input = await passwordInput();
			const describedBy = (input.getAttribute('aria-describedby') ?? '').split(' ');
			const description = document.getElementById(describedBy[0] ?? '');
			expect(description?.textContent).toContain('この操作を1回だけ許可します');
			expect(describedBy).toHaveLength(2);
		});

		it('読み込みに失敗したらエラー表示にフォーカスを移す', async () => {
			renderPage({
				gateway: createFakeAuthRequestGateway({ load: () => Promise.reject(new Error('失敗')) }),
			});
			const alert = await screen.findByRole('alert');
			await waitFor(() => expect(document.activeElement?.contains(alert)).toBe(true));
		});
	});
});
