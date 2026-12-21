// @vitest-environment happy-dom
import { DashboardPage } from '@/src/components/dashboard-page';
import { I18nProvider } from '@/src/components/i18n-provider';
import type { DashboardDataSource, DashboardSnapshot } from '@/src/dashboard/dashboard-snapshot';
import type { Locale } from '@/src/i18n/locale';
import type { Logger } from '@/src/logging/logger';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dashboardSnapshot } from '../helpers/dashboard-snapshot-fixture';
import { logEntry } from '../helpers/log-entry-fixture';

const createFakeLogger = () => ({ log: vi.fn<Logger['log']>().mockResolvedValue(logEntry(999)) });

/** 呼び出しごとに用意した結果を返すフェイクの取得元 */
const fakeSource = (...results: (DashboardSnapshot | Error)[]) => {
	const load = vi.fn<DashboardDataSource['load']>();
	for (const result of results) {
		if (result instanceof Error) load.mockRejectedValueOnce(result);
		else load.mockResolvedValueOnce(result);
	}
	return { load };
};

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderDashboard(
	source: DashboardDataSource,
	{
		logger = createFakeLogger(),
		locale = 'ja',
	}: { logger?: Pick<Logger, 'log'>; locale?: Locale } = {},
) {
	return render(
		<I18nProvider locale={locale}>
			<DashboardPage source={source} logger={logger} timeZone="Asia/Tokyo" />
		</I18nProvider>,
	);
}

const valueOf = (term: string) => {
	const dt = screen.getByText(term, { selector: 'dt' });
	return dt.nextElementSibling?.textContent;
};

describe('ダッシュボード（UI-003）', () => {
	it('読み込み中であることを表示する', () => {
		renderDashboard({ load: () => new Promise(() => {}) });
		expect(screen.getByRole('status').textContent).toBe('ダッシュボードを読み込んでいます…');
	});

	it('要件 13.2 の項目をすべて表示する', async () => {
		renderDashboard(fakeSource(dashboardSnapshot()));

		// 現在の保護状態と ACTIVE の注意書き
		expect(await screen.findByText('保護中（ACTIVE）')).toBeTruthy();
		expect(screen.getByTestId('active-note').textContent).toContain(
			'すべての操作経路が保護されていることを意味しません',
		);
		// 登録済み保護対象数・最近の遮断件数・最近の認証失敗件数・最終診断日時・バージョン
		expect(valueOf('登録済み保護対象数')).toBe('3 件');
		expect(valueOf('最近の遮断件数（7 日間）')).toBe('4 件');
		expect(valueOf('最近の認証失敗件数（7 日間）')).toBe('2 件');
		expect(valueOf('最終診断日時')).toBe('未実施');
		expect(valueOf('拡張機能バージョン')).toBe('1.2.3');
		// 識別済みアカウント
		const accounts = screen.getByRole('region', { name: '識別済みアカウント' });
		expect(accounts.textContent).toContain('テスト利用者 <user@example.com>');
		expect(accounts.textContent).toContain('識別済み');
		// 最近の操作（日時は指定したタイムゾーンで表示する）
		const table = screen.getByRole('table', { name: '最近の操作（新しい順）' });
		const cells = within(table)
			.getAllByRole('cell')
			.map((cell) => cell.textContent);
		expect(cells[0]).toContain('2026/01/01 09:30:00');
		expect(cells.slice(1)).toEqual(['TRASH', 'DENIED', 'BLOCKED']);
		// 未解消のエラー
		expect(screen.getByRole('region', { name: '未解消のエラー' }).textContent).toContain(
			'未解消のエラーはありません。',
		);
		// ログ保存状態・ログ使用容量
		expect(valueOf('ログ保存状態')).toContain('正常');
		expect(valueOf('ログ使用容量')).toBe('2 MB / 100 MB（1,200 件 / 上限 100,000 件）');
	});

	it('未解消のエラーを発生元とエラーコードで表示し、ログ保存の異常を保存状態に反映する', async () => {
		renderDashboard(
			fakeSource(
				dashboardSnapshot({
					extensionState: { status: 'ready', value: 'DEGRADED' },
					unresolvedIssues: {
						status: 'ready',
						value: [{ source: 'LOG_PERSISTENCE', errorCode: 'LOG_PERSIST_FAILED' }],
					},
				}),
			),
		);
		const issues = await screen.findByRole('region', { name: '未解消のエラー' });
		expect(issues.textContent).toContain('発生元: LOG_PERSISTENCE');
		expect(issues.textContent).toContain('エラーコード: LOG_PERSIST_FAILED');
		expect(valueOf('ログ保存状態')).toContain('ログを保存できていません');
	});

	it('取得できなかった項目は 0 件に見せず、エラーコードとともに取得できなかったことを表示する', async () => {
		renderDashboard(
			fakeSource(
				dashboardSnapshot({
					extensionState: { status: 'unavailable', errorCode: 'STORAGE_READ_FAILED' },
					protectedResourceCount: { status: 'unavailable', errorCode: 'STORAGE_READ_FAILED' },
					unresolvedIssues: { status: 'unavailable', errorCode: 'STORAGE_READ_FAILED' },
				}),
			),
		);
		expect(await screen.findByText('状態を確認できません')).toBeTruthy();
		expect(valueOf('登録済み保護対象数')).toContain('取得できませんでした（STORAGE_READ_FAILED）');
		expect(valueOf('ログ保存状態')).toContain('確認できません');
		// 他の項目は表示を続ける
		expect(valueOf('最近の遮断件数（7 日間）')).toBe('4 件');
	});

	it('件数が集計上限に達した場合は「以上」と表示し、診断日時を表示する', async () => {
		renderDashboard(
			fakeSource(
				dashboardSnapshot({
					recentBlockedCount: { status: 'ready', value: { count: 1000, capped: true } },
					lastDiagnosticAt: { status: 'ready', value: '2026-01-02T03:04:05.000Z' },
				}),
			),
		);
		await screen.findByText('保護中（ACTIVE）');
		expect(valueOf('最近の遮断件数（7 日間）')).toBe('1000 件以上');
		expect(valueOf('最終診断日時')).toContain('2026/01/02 12:04:05');
	});

	it('空のアカウント・操作を空であると表示する', async () => {
		renderDashboard(
			fakeSource(
				dashboardSnapshot({
					accounts: { status: 'ready', value: [] },
					recentOperations: { status: 'ready', value: [] },
				}),
			),
		);
		expect(await screen.findByText('識別済みのアカウントはありません。')).toBeTruthy();
		expect(screen.getByText('記録された操作はありません。')).toBeTruthy();
	});

	it('読み込みに失敗した場合はエラーコード付きで表示し、記録したうえで再読み込みできる', async () => {
		const logger = createFakeLogger();
		const source = fakeSource(new Error('boom'), dashboardSnapshot());
		renderDashboard(source, { logger });

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_READ_FAILED');
		expect(logger.log).toHaveBeenCalledWith(
			expect.objectContaining({
				level: 'ERROR',
				event: 'dashboard.load_failed',
				result: 'FAILURE',
			}),
		);

		await userEvent.click(screen.getByRole('button', { name: '再読み込み' }));
		expect(await screen.findByText('保護中（ACTIVE）')).toBeTruthy();
		expect(source.load).toHaveBeenCalledTimes(2);
	});

	it('英語表示に切り替えられる', async () => {
		renderDashboard(fakeSource(dashboardSnapshot()), { locale: 'en' });
		expect(await screen.findByText('Protecting (ACTIVE)')).toBeTruthy();
		expect(valueOf('Registered protected items')).toBe('3');
	});
});
