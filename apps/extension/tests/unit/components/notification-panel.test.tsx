// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { NotificationPanel, type NotificationSource } from '@/src/components/notification-panel';
import type { Locale } from '@/src/i18n/locale';
import type { ActiveNotification } from '@/src/schemas/active-notification';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uuid } from '../helpers/log-entry-fixture';

afterEach(cleanup);

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

const notification = (overrides: Partial<ActiveNotification>): ActiveNotification => ({
	id: uuid(1),
	causeKey: 'log:storage:storage.write:STORAGE_WRITE_FAILED:ERROR',
	level: 'ERROR',
	channels: ['BADGE', 'RELATED_SCREEN'],
	persistent: false,
	module: 'storage',
	event: 'storage.write',
	errorCode: 'STORAGE_WRITE_FAILED',
	message: null,
	firstOccurredAt: T0,
	lastOccurredAt: T0,
	lastNotifiedAt: T0,
	occurrenceCount: 1,
	suppressedCount: 0,
	...overrides,
});

const createSource = (load: () => Promise<readonly ActiveNotification[]>) => {
	let listener: (() => void) | null = null;
	const unsubscribe = vi.fn();
	const source: NotificationSource = {
		load: vi.fn(load),
		subscribe: (next) => {
			listener = next;
			return unsubscribe;
		},
	};
	return { source, unsubscribe, notifyChange: () => listener?.() };
};

const renderPanel = (source: NotificationSource, locale: Locale = 'ja') =>
	render(
		<I18nProvider locale={locale}>
			<NotificationPanel source={source} timeZone="UTC" />
		</I18nProvider>,
	);

describe('NotificationPanel', () => {
	it('FATAL は重大警告、ERROR はエラー、WARN は警告として表示する（AC-066）', async () => {
		const { source } = createSource(() =>
			Promise.resolve([
				notification({
					causeKey: 'fatal',
					level: 'FATAL',
					channels: ['BADGE', 'CRITICAL_ALERT'],
					errorCode: 'UNHANDLED_EXCEPTION',
				}),
				notification({ causeKey: 'error', message: '設定を保存できませんでした' }),
				notification({
					causeKey: 'warn',
					level: 'WARN',
					channels: ['ADMIN_WARNING'],
					errorCode: null,
				}),
			]),
		);
		renderPanel(source);
		await screen.findByText('重大な警告');
		const alerts = screen.getAllByRole('alert');
		expect(alerts).toHaveLength(2);
		expect(alerts[0]?.dataset.level).toBe('FATAL');
		expect(alerts[0]?.textContent).toContain('エラーコード: UNHANDLED_EXCEPTION');
		expect(alerts[1]?.textContent).toContain('エラー');
		expect(alerts[1]?.textContent).toContain('保存データの書き込みに失敗しました。');
		expect(alerts[1]?.textContent).toContain('設定を保存できませんでした');
		const warning = screen.getByText('警告').closest('li');
		expect(warning?.getAttribute('role')).toBe('status');
		expect(warning?.textContent).not.toContain('エラーコード');
	});

	it('同一原因の発生回数と抑制した回数、最終発生日時を表示する（AC-067）', async () => {
		const { source } = createSource(() =>
			Promise.resolve([notification({ occurrenceCount: 5, suppressedCount: 4 })]),
		);
		renderPanel(source);
		expect(await screen.findByText('同じ原因で 5 回発生（うち 4 回は通知を抑制）')).toBeTruthy();
		expect(screen.getByText(/最終発生日時: 2026\/01\/01 00:00:00/)).toBeTruthy();
	});

	it('保護機能に影響する異常は原因が解消するまで表示することを示す', async () => {
		const { source } = createSource(() =>
			Promise.resolve([
				notification({
					causeKey: 'issue:LOG_PERSISTENCE',
					persistent: true,
					errorCode: 'LOG_PERSIST_FAILED',
				}),
			]),
		);
		renderPanel(source);
		expect(
			await screen.findByText('保護機能に影響する異常です。原因が解消するまで表示します。'),
		).toBeTruthy();
	});

	it('通知がない場合はその旨を表示し、保存内容が変わったら読み込み直す', async () => {
		let current: ActiveNotification[] = [];
		const { source, notifyChange } = createSource(() => Promise.resolve(current));
		renderPanel(source);
		expect(await screen.findByText('未解消のエラー・警告はありません。')).toBeTruthy();

		current = [notification({})];
		act(() => notifyChange());
		await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
		expect(source.load).toHaveBeenCalledTimes(2);
	});

	it('読み込めない場合はエラーコード付きで表示する', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const { source } = createSource(() => Promise.reject(new Error('unavailable')));
		renderPanel(source, 'en');
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('Error code: STORAGE_READ_FAILED');
		expect(alert.textContent).toContain('Could not show errors and warnings.');
		expect(consoleError).toHaveBeenCalled();
		consoleError.mockRestore();
	});

	it('画面を閉じたら購読を解除する', async () => {
		const { source, unsubscribe } = createSource(() => Promise.resolve([]));
		const { unmount } = renderPanel(source);
		await screen.findByText('未解消のエラー・警告はありません。');
		unmount();
		expect(unsubscribe).toHaveBeenCalledTimes(1);
	});
});
