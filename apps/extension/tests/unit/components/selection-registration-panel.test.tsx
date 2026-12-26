// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { SelectionRegistrationPanel } from '@/src/components/selection-registration-panel';
import { AppError } from '@/src/errors/app-error';
import type { Logger } from '@/src/logging/logger';
import type { SelectionRegistrationGateway } from '@/src/operations/selection-registration-port';
import type {
	SelectionView,
	SelectionViewResource,
} from '@/src/operations/selection-registration-service';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logEntry } from '../helpers/log-entry-fixture';

afterEach(cleanup);

const resource = (overrides: Partial<SelectionViewResource> = {}): SelectionViewResource => ({
	resourceId: 'folder-1',
	resourceType: 'folder',
	typeConfirmed: true,
	name: '資料',
	alreadyRegistered: false,
	ancestors: 'COMPLETE',
	...overrides,
});

const setup = async (view: SelectionView | Error) => {
	const gateway = {
		load: vi.fn<SelectionRegistrationGateway['load']>(async () => {
			if (view instanceof Error) throw view;
			return view;
		}),
		register: vi.fn<SelectionRegistrationGateway['register']>(async (choices) =>
			choices.map(({ resourceId }) => ({ resourceId, status: 'REGISTERED' as const })),
		),
	};
	const logger = { log: vi.fn<Logger['log']>().mockResolvedValue(logEntry(1)) };
	const user = userEvent.setup();
	render(
		<I18nProvider locale="ja">
			<SelectionRegistrationPanel gateway={gateway} logger={logger} />
		</I18nProvider>,
	);
	expect(gateway.load).not.toHaveBeenCalled();
	await user.click(screen.getByRole('button', { name: '選択中の項目を読み取る' }));
	return { gateway, logger, user };
};

const ready = (...resources: SelectionViewResource[]): SelectionView => ({
	status: 'READY',
	accountEmail: 'user@example.com',
	resources,
});

describe('選択中の項目の登録（FR-002）', () => {
	it('フォルダは階層を既定とし、単体に変えて登録できる', async () => {
		const { gateway, user } = await setup(ready(resource()));
		expect(await screen.findByText('アカウント: user@example.com')).toBeTruthy();
		const mode = screen.getByLabelText<HTMLSelectElement>('「資料」の保護方式');
		expect(mode.value).toBe('recursive');

		await user.selectOptions(mode, 'self');
		await user.click(screen.getByRole('button', { name: '1 件を登録する' }));

		expect(gateway.register).toHaveBeenCalledWith([
			{ resourceId: 'folder-1', resourceType: 'folder', protectionMode: 'self' },
		]);
		expect(await screen.findByText('「資料」を保護対象に登録しました。')).toBeTruthy();
	});

	it('種別を確認できない場合は、利用者が選ぶまで登録できない', async () => {
		const { gateway, user } = await setup(
			ready(resource({ resourceType: 'file', typeConfirmed: false })),
		);
		const submit = await screen.findByRole('button', { name: /件を登録する/ });
		expect(submit.hasAttribute('disabled')).toBe(true);

		await user.selectOptions(screen.getByLabelText('「資料」の種別'), 'folder');
		await user.click(screen.getByRole('button', { name: '1 件を登録する' }));
		expect(gateway.register).toHaveBeenCalledWith([
			{ resourceId: 'folder-1', resourceType: 'folder', protectionMode: 'recursive' },
		]);
	});

	it('登録済みの項目とショートカットは登録の対象にしない', async () => {
		await setup(
			ready(
				resource({ alreadyRegistered: true }),
				resource({ resourceId: 'link-1', resourceType: 'shortcut', name: 'リンク' }),
			),
		);
		expect(await screen.findByText('この対象は既に登録されています。')).toBeTruthy();
		expect(screen.getByText(/ショートカットは登録できません/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: /件を登録する/ })).toBeNull();
	});

	it.each([
		['PARTIAL', /一部しか取得できませんでした/],
		['NONE', /上位フォルダの情報を取得できません/],
	] as const)('祖先が不完全（%s）な場合はその旨を表示する（10.3）', async (ancestors, message) => {
		await setup(ready(resource({ ancestors })));
		expect(await screen.findByText(message)).toBeTruthy();
	});

	it('選択がない場合は次の行動を示す', async () => {
		await setup({ status: 'UNAVAILABLE', reason: 'NO_TARGETS' });
		expect((await screen.findByRole('alert')).textContent).toContain('選択中の項目がありません');
	});

	it('一部が失敗した場合は、保護されていないことを示す', async () => {
		const { gateway, user } = await setup(ready(resource()));
		gateway.register.mockResolvedValue([{ resourceId: 'folder-1', status: 'FAILED' }]);
		await user.click(await screen.findByRole('button', { name: '1 件を登録する' }));
		expect((await screen.findByRole('alert')).textContent).toContain('保護されていません');
	});

	it('通信に失敗した場合はエラーコードを表示して記録する', async () => {
		const { logger } = await setup(new AppError('PROCESS_INTERRUPTED', 'disconnected'));
		expect(await screen.findByText('PROCESS_INTERRUPTED')).toBeTruthy();
		expect(logger.log).toHaveBeenCalledWith(
			expect.objectContaining({ errorCode: 'PROCESS_INTERRUPTED' }),
		);
	});
});
