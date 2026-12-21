// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { type CopyText, LogDetailPage } from '@/src/components/log-detail-page';
import type { Logger } from '@/src/logging/logger';
import type { LogEntry } from '@/src/schemas/log-entry';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLogQuerySource } from '../helpers/fake-log-query-source';
import { logEntry, uuid } from '../helpers/log-entry-fixture';

type LogFn = Pick<Logger, 'log'>;

const createFakeLogger = () => ({ log: vi.fn<LogFn['log']>().mockResolvedValue(logEntry(999)) });

const TRACE = uuid(900);
const ROOT_SPAN = uuid(901);
const CHILD_SPAN = uuid(902);

const at = (ms: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + ms).toISOString();

/** 認証 Span（ルート）と、その中の検証 Span（子）からなる Trace */
const traceEntries = (): LogEntry[] => [
	logEntry(1, {
		timestamp: at(0),
		traceId: TRACE,
		spanId: ROOT_SPAN,
		event: 'auth.started',
		module: 'auth',
		result: 'STARTED',
		durationMs: null,
	}),
	logEntry(2, {
		timestamp: at(15),
		traceId: TRACE,
		spanId: CHILD_SPAN,
		parentSpanId: ROOT_SPAN,
		event: 'auth.verify',
		module: 'auth.password',
		level: 'ERROR',
		result: 'FAILURE',
		durationMs: 12,
		operationId: uuid(300),
		accountId: 'account-1',
		resourceIds: ['resource-1', 'resource-2'],
		errorCode: 'AUTH_FAILED',
		errorMessage: 'パスワードが一致しません',
		stackTrace: 'Error: パスワードが一致しません\n    at verify (auth.ts:10:5)',
		context: { attempt: 2 },
	}),
	logEntry(3, {
		timestamp: at(40),
		traceId: TRACE,
		spanId: ROOT_SPAN,
		event: 'auth.finished',
		module: 'auth',
		result: 'FAILURE',
		durationMs: 40,
	}),
	logEntry(4, { timestamp: at(5), traceId: uuid(950), event: 'other.trace' }),
];

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderDetail(
	entry: LogEntry,
	{
		source = new FakeLogQuerySource(traceEntries()),
		logger = createFakeLogger(),
		copyText = vi.fn<CopyText>().mockResolvedValue(undefined),
		onSelect = vi.fn<(entry: LogEntry) => void>(),
		onBack = vi.fn<() => void>(),
	}: {
		source?: FakeLogQuerySource;
		logger?: LogFn;
		copyText?: CopyText;
		onSelect?: (entry: LogEntry) => void;
		onBack?: () => void;
	} = {},
) {
	render(
		<I18nProvider locale="ja">
			<LogDetailPage
				entry={entry}
				source={source}
				logger={logger}
				onSelect={onSelect}
				onBack={onBack}
				copyText={copyText}
				timeZone="Asia/Tokyo"
			/>
		</I18nProvider>,
	);
	return { source, logger, copyText, onSelect, onBack };
}

const failedEntry = () => traceEntries()[1] as LogEntry;

const traceRows = async () => {
	const table = await screen.findByRole('table', { name: /操作トレース/ });
	return within(table).getAllByRole('row').slice(1);
};

describe('ログ詳細画面（UI-011）', () => {
	it('構造化データ・エラー詳細・スタックトレース・関連する操作を表示する', async () => {
		renderDetail(failedEntry());

		const structured = screen.getByLabelText('構造化データ').textContent ?? '';
		expect(JSON.parse(structured)).toEqual(failedEntry());

		const errorSection = screen.getByRole('heading', { name: 'エラー詳細' }).parentElement;
		expect(errorSection?.textContent).toContain('AUTH_FAILED');
		expect(errorSection?.textContent).toContain('パスワードが一致しません');

		expect(screen.getByLabelText('スタックトレース').textContent).toBe(
			'Error: パスワードが一致しません\n    at verify (auth.ts:10:5)',
		);

		const related = screen.getByRole('heading', { name: '関連する操作' }).parentElement;
		expect(related?.textContent).toContain('TRASH');
		expect(related?.textContent).toContain(uuid(300));
		expect(related?.textContent).toContain('account-1');
		expect(related?.textContent).toContain('resource-1, resource-2');

		expect(screen.getByText('2026/01/01 09:00:00 JST')).toBeTruthy();
		await traceRows();
	});

	it('エラー情報やスタックトレースがない場合はその旨を表示する', async () => {
		renderDetail(traceEntries()[0] as LogEntry);
		expect(screen.getByText('このログにエラー情報はありません。')).toBeTruthy();
		expect(screen.getByText('スタックトレースは記録されていません。')).toBeTruthy();
		await traceRows();
	});

	it('表示時に見出しへフォーカスし、戻るボタンで一覧に戻る', async () => {
		const user = userEvent.setup();
		const { onBack } = renderDetail(failedEntry());
		expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'ログ詳細' }));
		await user.click(screen.getByRole('button', { name: 'ログ一覧に戻る' }));
		expect(onBack).toHaveBeenCalledOnce();
	});

	describe('コピー', () => {
		it('ログ詳細を JSON でコピーし、完了を通知する', async () => {
			const user = userEvent.setup();
			const { copyText } = renderDetail(failedEntry());
			await user.click(screen.getByRole('button', { name: 'ログ詳細をコピー' }));
			expect(copyText).toHaveBeenCalledWith(JSON.stringify(failedEntry(), null, 2));
			expect(
				await screen.findByText('ログ詳細を JSON 形式でクリップボードにコピーしました。'),
			).toBeTruthy();
		});

		it('コピーに失敗した場合は理由と代わりの方法を示し、共通 Logger に記録する', async () => {
			const user = userEvent.setup();
			const failure = new Error('クリップボードを使えません');
			const { logger } = renderDetail(failedEntry(), {
				copyText: vi.fn<CopyText>().mockRejectedValue(failure),
			});
			await user.click(screen.getByRole('button', { name: 'ログ詳細をコピー' }));
			expect(
				await screen.findByText(
					'ログ詳細をコピーできませんでした。構造化データの欄を選択してコピーしてください。',
				),
			).toBeTruthy();
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({
					event: 'log_detail.copy_failed',
					result: 'FAILURE',
					error: failure,
				}),
			);
		});
	});
});

describe('操作トレース（UI-012）', () => {
	it('同一 Trace ID のログを Span の親子関係つきで古い順に並べ、経過時間と処理時間を示す', async () => {
		const { source } = renderDetail(failedEntry());
		const rows = await traceRows();
		expect(source.lastRequest?.filter).toEqual({ traceId: TRACE });

		const cells = rows.map((row) =>
			within(row)
				.getAllByRole('cell')
				.map((cell) => cell.textContent),
		);
		expect(cells).toEqual([
			['+0 ms', '階層 0auth.started', 'auth', ROOT_SPAN, 'STARTED', '—'],
			[
				'+15 ms',
				'階層 1└▶ auth.verify 表示中のログ',
				'auth.password',
				CHILD_SPAN,
				'FAILURE',
				'12 ms',
			],
			['+40 ms', '階層 0auth.finished', 'auth', ROOT_SPAN, 'FAILURE', '40 ms'],
		]);
		expect(rows[1]?.getAttribute('aria-current')).toBe('true');
		expect(screen.queryByText('other.trace')).toBeNull();
	});

	it('トレース内の別のログを選ぶと、そのログを渡す', async () => {
		const user = userEvent.setup();
		const { onSelect } = renderDetail(failedEntry());
		await traceRows();
		await user.click(screen.getByRole('button', { name: 'auth.finished' }));
		expect(onSelect).toHaveBeenCalledWith(traceEntries()[2]);
	});

	it('Trace ID がないログでは操作トレースを表示できない理由を示す', () => {
		const source = new FakeLogQuerySource();
		renderDetail(logEntry(5, { traceId: null }), { source });
		expect(
			screen.getByText('このログには Trace ID がないため、操作トレースを表示できません。'),
		).toBeTruthy();
		expect(source.requests).toEqual([]);
	});

	it('取得に失敗した場合はエラーコード付きで表示し、共通 Logger に記録して、再読み込みできる', async () => {
		const user = userEvent.setup();
		const source = new FakeLogQuerySource(traceEntries());
		const failure = new Error('読み込み失敗');
		source.failure = failure;
		const { logger } = renderDetail(failedEntry(), { source });

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_READ_FAILED');
		expect(alert.textContent).toContain('操作トレースを読み込めませんでした。');
		expect(logger.log).toHaveBeenCalledWith(
			expect.objectContaining({
				event: 'log_trace.search_failed',
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
				error: failure,
			}),
		);

		source.failure = null;
		await user.click(within(alert).getByRole('button', { name: '再読み込み' }));
		expect(await traceRows()).toHaveLength(3);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('失敗の記録にも失敗した場合は握りつぶさずコンソールに出力する', async () => {
		const source = new FakeLogQuerySource(traceEntries());
		source.failure = new Error('読み込み失敗');
		const logger = { log: vi.fn<LogFn['log']>().mockRejectedValue(new Error('保存失敗')) };
		renderDetail(failedEntry(), { source, logger });
		await screen.findByRole('alert');
		await vi.waitFor(() => {
			expect(console.error).toHaveBeenCalledWith(
				expect.stringContaining('[LOG_PERSIST_FAILED]'),
				expect.anything(),
			);
		});
	});
});
