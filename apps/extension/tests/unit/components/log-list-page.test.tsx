// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { I18nProvider } from '@/src/components/i18n-provider';
import type { RequestLogDeletionAuthorization } from '@/src/components/log-deletion-panel';
import { LogListPage } from '@/src/components/log-list-page';
import type { Locale } from '@/src/i18n/locale';
import { IndexedDbLogQuery } from '@/src/logging/indexed-db-log-query';
import { IndexedDbLogStore } from '@/src/logging/indexed-db-log-store';
import { createLogDatabase } from '@/src/logging/log-database';
import type { LogExporter, LogExportRequest } from '@/src/logging/log-export';
import type { LogQuerySource } from '@/src/logging/log-query';
import { createLogger, type Logger } from '@/src/logging/logger';
import type { LogDeletionService } from '@/src/operations/log-deletion';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLogQuerySource } from '../helpers/fake-log-query-source';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

type LogFn = Pick<Logger, 'log'>;

const createFakeLogger = () => ({ log: vi.fn<LogFn['log']>().mockResolvedValue(logEntry(999)) });

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderPage(
	source: LogQuerySource,
	{
		logger = createFakeLogger(),
		exporter,
		deleter,
		requestDeletionAuthorization,
		pageSize = 50,
		locale = 'ja',
	}: {
		logger?: LogFn;
		exporter?: LogExporter;
		deleter?: Pick<LogDeletionService, 'deleteLogs'>;
		requestDeletionAuthorization?: RequestLogDeletionAuthorization;
		pageSize?: number;
		locale?: Locale;
	} = {},
) {
	return render(
		<I18nProvider locale={locale}>
			<LogListPage
				source={source}
				logger={logger}
				exporter={exporter}
				deleter={deleter}
				requestDeletionAuthorization={requestDeletionAuthorization}
				pageSize={pageSize}
				timeZone="Asia/Tokyo"
			/>
		</I18nProvider>,
	);
}

const rows = () => screen.getAllByRole('row').slice(1);

describe('ログ一覧画面（UI-010）', () => {
	describe('一覧表示（FR-037）', () => {
		it('FR-037 の項目を列として表示し、日時をタイムゾーンに合わせて表示する', async () => {
			renderPage(
				new FakeLogQuerySource([
					logEntry(1, {
						timestamp: '2026-01-01T00:30:15.000Z',
						level: 'ERROR',
						category: 'AUTH',
						module: 'auth',
						event: 'auth.verify',
						operation: null,
						result: 'FAILURE',
						durationMs: 12,
						message: '追加認証に失敗しました',
					}),
				]),
			);
			const table = await screen.findByRole('table');
			const headers = within(table)
				.getAllByRole('columnheader')
				.map((header) => header.textContent);
			expect(headers).toEqual([
				'発生日時',
				'レベル',
				'分類',
				'モジュール',
				'イベント',
				'対象操作',
				'実行結果',
				'処理時間',
				'メッセージ',
				'詳細',
			]);
			const cells = within(rows()[0] as HTMLElement)
				.getAllByRole('cell')
				.map((cell) => cell.textContent);
			expect(cells[0]).toContain('2026/01/01 09:30:15');
			expect(cells.slice(1)).toEqual([
				'✕ERROR',
				'AUTH',
				'auth',
				'auth.verify',
				'—',
				'FAILURE',
				'12 ms',
				'追加認証に失敗しました',
				'詳細',
			]);
			expect(table.querySelector('time')?.getAttribute('dateTime')).toBe(
				'2026-01-01T00:30:15.000Z',
			);
		});

		it('ログが無い場合はその旨を表示する', async () => {
			renderPage(new FakeLogQuerySource());
			expect(await screen.findByText('条件に一致するログはありません。')).toBeTruthy();
			expect(screen.queryByRole('table')).toBeNull();
		});

		it('ページ単位で取得し、前後のページに移動できる', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource([1, 2, 3].map((n) => logEntry(n)));
			renderPage(source, { pageSize: 2 });

			expect(await screen.findByText('1 ページ目、2 件を表示しています。')).toBeTruthy();
			expect(source.lastRequest).toEqual({ filter: {}, offset: 0, limit: 2 });
			const previous = screen.getByRole('button', { name: '前のページ' }) as HTMLButtonElement;
			expect(previous.disabled).toBe(true);

			await user.click(screen.getByRole('button', { name: '次のページ' }));
			expect(await screen.findByText('2 ページ目、1 件を表示しています。')).toBeTruthy();
			expect(source.lastRequest).toEqual({ filter: {}, offset: 2, limit: 2 });
			expect(rows()).toHaveLength(1);
			expect(
				(screen.getByRole('button', { name: '次のページ' }) as HTMLButtonElement).disabled,
			).toBe(true);

			await user.click(previous);
			expect(await screen.findByText('1 ページ目、2 件を表示しています。')).toBeTruthy();
		});

		it('英語表示では文言と日時表記を切り替える', async () => {
			renderPage(new FakeLogQuerySource([logEntry(1)]), { locale: 'en' });
			expect(await screen.findByRole('columnheader', { name: 'Date and time' })).toBeTruthy();
			expect(screen.getByRole('heading', { name: 'Logs' })).toBeTruthy();
		});
	});

	describe('検索・絞り込み（FR-038、AC-056）', () => {
		it('FR-038 の全条件を検索条件として渡す', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource();
			renderPage(source);
			await screen.findByText('条件に一致するログはありません。');

			const form = screen.getByRole('search');
			const field = (name: string) => within(form).getByLabelText(name);
			await user.type(field('開始日時'), '2026-01-01T09:00');
			await user.type(field('終了日時'), '2026-01-02T09:00');
			await user.selectOptions(field('ログレベル'), 'ERROR');
			await user.selectOptions(field('ログ分類'), 'AUTH');
			await user.type(field('アカウント'), 'account-2');
			await user.type(field('リソースID'), 'resource-x');
			await user.type(field('Trace ID'), uuid(1002));
			await user.type(field('Span ID'), uuid(2002));
			await user.selectOptions(field('操作種別'), 'PERMANENT_DELETE');
			await user.selectOptions(field('実行結果'), 'FAILURE');
			await user.type(field('エラーコード'), 'AUTH_FAILED');
			await user.type(field('発生モジュール'), 'auth');
			await user.type(field('フリーワード'), '追加認証');
			await user.click(screen.getByRole('button', { name: '検索' }));

			await vi.waitFor(() =>
				expect(source.lastRequest?.filter).toEqual({
					from: new Date(2026, 0, 1, 9, 0, 0, 0).toISOString(),
					to: new Date(2026, 0, 2, 9, 0, 59, 999).toISOString(),
					level: 'ERROR',
					category: 'AUTH',
					accountId: 'account-2',
					resourceId: 'resource-x',
					traceId: uuid(1002),
					spanId: uuid(2002),
					operation: 'PERMANENT_DELETE',
					result: 'FAILURE',
					errorCode: 'AUTH_FAILED',
					module: 'auth',
					keyword: '追加認証',
				}),
			);
		});

		it('条件に一致するログだけを表示し、1ページ目から表示し直す', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource([
				logEntry(1, { level: 'ERROR', message: '一致するログ' }),
				logEntry(2),
				logEntry(3),
			]);
			renderPage(source, { pageSize: 2 });
			await screen.findByText('1 ページ目、2 件を表示しています。');
			await user.click(screen.getByRole('button', { name: '次のページ' }));
			await screen.findByText('2 ページ目、1 件を表示しています。');

			await user.selectOptions(screen.getByLabelText('ログレベル'), 'ERROR');
			await user.click(screen.getByRole('button', { name: '検索' }));

			expect(await screen.findByText('1 ページ目、1 件を表示しています。')).toBeTruthy();
			expect(source.lastRequest).toEqual({ filter: { level: 'ERROR' }, offset: 0, limit: 2 });
			expect(rows()).toHaveLength(1);
			expect(screen.getByText('一致するログ')).toBeTruthy();
		});

		it('開始日時が終了日時より後の場合は検索せずに理由を示す', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource();
			renderPage(source);
			await screen.findByText('条件に一致するログはありません。');
			const requests = source.requests.length;

			await user.type(screen.getByLabelText('開始日時'), '2026-01-02T00:00');
			await user.type(screen.getByLabelText('終了日時'), '2026-01-01T00:00');
			await user.click(screen.getByRole('button', { name: '検索' }));

			expect((await screen.findByRole('alert')).textContent).toContain(
				'日時範囲が正しくありません',
			);
			expect(source.requests).toHaveLength(requests);
		});

		it('条件をクリアすると全件の表示に戻る', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource([logEntry(1)]);
			renderPage(source);
			await screen.findByRole('table');
			const keyword = screen.getByLabelText('フリーワード') as HTMLInputElement;
			await user.type(keyword, '該当なし');
			await user.click(screen.getByRole('button', { name: '検索' }));
			await screen.findByText('条件に一致するログはありません。');

			await user.click(screen.getByRole('button', { name: '条件をクリア' }));

			expect(await screen.findByRole('table')).toBeTruthy();
			expect(source.lastRequest?.filter).toEqual({});
			expect(keyword.value).toBe('');
		});
	});

	describe('取得失敗', () => {
		it('エラーコード付きで表示し、共通 Logger に記録して、再読み込みできる', async () => {
			const user = userEvent.setup();
			const logger = createFakeLogger();
			const source = new FakeLogQuerySource([logEntry(1)]);
			const failure = new Error('IndexedDB is unavailable');
			source.failure = failure;
			renderPage(source, { logger });

			const alert = await screen.findByRole('alert');
			expect(alert.textContent).toContain('STORAGE_READ_FAILED');
			expect(alert.textContent).toContain('ログの記録は続いています');
			expect(screen.queryByRole('table')).toBeNull();
			await vi.waitFor(() =>
				expect(logger.log).toHaveBeenCalledWith(
					expect.objectContaining({
						level: 'ERROR',
						category: 'LOGGING',
						result: 'FAILURE',
						error: failure,
						errorCode: 'STORAGE_READ_FAILED',
					}),
				),
			);

			source.failure = null;
			await user.click(screen.getByRole('button', { name: '再読み込み' }));
			expect(await screen.findByRole('table')).toBeTruthy();
			expect(screen.queryByRole('alert')).toBeNull();
		});

		it('失敗の記録にも失敗した場合は握りつぶさずコンソールに出力する', async () => {
			const logError = new Error('log store is unavailable');
			const logger = { log: vi.fn<LogFn['log']>().mockRejectedValue(logError) };
			const source = new FakeLogQuerySource();
			source.failure = new Error('read failed');
			renderPage(source, { logger });

			await screen.findByRole('alert');
			await vi.waitFor(() =>
				expect(console.error).toHaveBeenCalledWith(
					expect.stringContaining('LOG_PERSIST_FAILED'),
					expect.objectContaining({ logError }),
				),
			);
		});
	});

	describe('ログ詳細への移動（UI-011）', () => {
		it('行の詳細ボタンで詳細を開き、戻ると検索条件とページを保ったまま一覧に戻る', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource([
				logEntry(1, { message: '1件目', level: 'ERROR' }),
				logEntry(2, { message: '2件目' }),
			]);
			renderPage(source);
			await screen.findByText('1件目');

			await user.selectOptions(screen.getByLabelText('ログレベル'), 'ERROR');
			await user.click(screen.getByRole('button', { name: '検索' }));
			await screen.findByText('1 ページ目、1 件を表示しています。');

			await user.click(screen.getByRole('button', { name: /のログの詳細を表示$/ }));
			const heading = await screen.findByRole('heading', { name: 'ログ詳細' });
			expect(document.activeElement).toBe(heading);
			expect(screen.queryByRole('heading', { name: 'ログ一覧' })).toBeNull();
			expect(screen.getByLabelText('構造化データ').textContent).toContain('"message": "1件目"');

			await user.click(screen.getByRole('button', { name: 'ログ一覧に戻る' }));
			expect(await screen.findByRole('heading', { name: 'ログ一覧' })).toBeTruthy();
			expect((screen.getByLabelText('ログレベル') as HTMLSelectElement).value).toBe('ERROR');
			expect(screen.getByText('1件目')).toBeTruthy();
			expect(screen.queryByText('2件目')).toBeNull();
		});
	});

	describe('エクスポートとの連携（FR-040）', () => {
		it('「絞り込み条件で出力」に一覧へ適用中の条件と同じ判定を渡す', async () => {
			const user = userEvent.setup();
			vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
			vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
			const requests: LogExportRequest[] = [];
			const exporter: LogExporter = {
				exportTo: vi.fn(),
				exportToFile: async (request) => {
					requests.push(request);
					return {
						format: request.format,
						scope: request.filter ? 'filtered' : 'all',
						exportedCount: 1,
						scannedCount: 2,
						fileName: 'logs.json',
						blob: new Blob(['[]']),
					};
				},
			};
			renderPage(new FakeLogQuerySource([logEntry(1)]), { exporter });
			await screen.findByRole('table');

			await user.selectOptions(screen.getByLabelText('ログレベル'), 'ERROR');
			await user.click(screen.getByRole('button', { name: '検索' }));
			await screen.findByText('条件に一致するログはありません。');
			await user.click(screen.getByRole('button', { name: '絞り込み条件で出力' }));

			await vi.waitFor(() => expect(requests).toHaveLength(1));
			const filter = requests[0]?.filter;
			expect(filter?.(logEntry(2, { level: 'ERROR' }))).toBe(true);
			expect(filter?.(logEntry(3, { level: 'INFO' }))).toBe(false);
		});

		it('エクスポート処理を渡さない場合はエクスポート操作を表示しない', async () => {
			renderPage(new FakeLogQuerySource([logEntry(1)]));
			await screen.findByRole('table');
			expect(screen.queryByRole('button', { name: '絞り込み条件で出力' })).toBeNull();
		});
	});

	describe('ログ削除との連携（FR-042）', () => {
		it('追加認証を経て削除した後、一覧を再読み込みする', async () => {
			const user = userEvent.setup();
			const source = new FakeLogQuerySource([logEntry(1), logEntry(2)]);
			const deleteLogs = vi.fn<LogDeletionService['deleteLogs']>(async (request) => {
				if (request.authorization === null) {
					return {
						status: 'auth_required',
						scope: { accountId: 'extension-settings', resourceIds: ['settings:DELETE_LOGS'] },
					};
				}
				source.entries = [];
				return {
					status: 'deleted',
					range: { from: null, to: null },
					deletedCount: 2,
					executedAt: '2026-06-01T00:00:00.000Z',
				};
			});
			renderPage(source, {
				deleter: { deleteLogs },
				requestDeletionAuthorization: () =>
					Promise.resolve({ grantId: 'grant-1', binding: { operation: 'DELETE_LOGS' } }),
			});
			await screen.findByRole('table');

			await user.click(screen.getByRole('button', { name: /ログを削除/ }));
			await user.click(screen.getByRole('button', { name: /削除を実行/ }));

			expect(await screen.findByText('2 件のログを削除しました。')).toBeTruthy();
			expect(await screen.findByText('条件に一致するログはありません。')).toBeTruthy();
			expect(deleteLogs).toHaveBeenCalledTimes(2);
		});

		it('削除処理を渡さない場合は削除操作を表示しない', async () => {
			renderPage(new FakeLogQuerySource([logEntry(1)]));
			await screen.findByRole('table');
			expect(screen.queryByRole('button', { name: /ログを削除/ })).toBeNull();
		});
	});

	describe('表示フィルターと記録の独立（AC-069）', () => {
		it('表示フィルターを変更してもログの記録は続き、条件を戻すと新しいログが表示される', async () => {
			const user = userEvent.setup();
			const db = createLogDatabase('test-log-list-page-ac069');
			try {
				const store = new IndexedDbLogStore(db);
				await store.write(logEntry(1, { level: 'ERROR', message: '既存のエラー' }));
				let id = 0;
				const logger = createLogger({
					module: 'test',
					sink: store,
					extensionVersion: '1.0.0',
					now: () => Date.parse('2026-02-01T00:00:00.000Z'),
					generateId: () => uuid(5000 + ++id),
				});
				renderPage(new IndexedDbLogQuery(db), { logger });
				await screen.findByText('既存のエラー');

				await user.selectOptions(screen.getByLabelText('ログレベル'), 'ERROR');
				await user.click(screen.getByRole('button', { name: '検索' }));
				await screen.findByText('1 ページ目、1 件を表示しています。');

				// 表示対象外のレベルのログも記録される
				await logger.log({
					level: 'INFO',
					category: 'SYSTEM',
					event: 'test.recorded',
					message: 'フィルター変更後に記録したログ',
					result: 'SUCCESS',
				});
				expect(await store.count()).toBe(2);

				await user.click(screen.getByRole('button', { name: '条件をクリア' }));
				expect(await screen.findByText('フィルター変更後に記録したログ')).toBeTruthy();
			} finally {
				db.close();
				await db.delete({ disableAutoOpen: false });
			}
		});
	});
});
