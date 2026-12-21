// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import { InitialSetupPage } from '@/src/components/initial-setup-page';
import type { Locale } from '@/src/i18n/locale';
import { createInitialSetupService, SETUP_EVENTS } from '@/src/operations/initial-setup-service';
import type {
	ProtectedResourceGateway,
	RegisterByUrlInput,
} from '@/src/operations/protected-resource-gateway';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createFakeAuthSettingsService,
	createFakeUiLogger,
	DUMMY_CODES,
} from '../helpers/fake-auth-settings-service';
import {
	createFakeSetupData,
	createFakeSetupPorts,
	type FakeSetupData,
	TEST_ACCOUNT,
} from '../helpers/fake-initial-setup';
import { protectedResource, uuid } from '../helpers/storage-test-setup';

/** テスト用のダミー値。実在のパスワードではない */
const PASSWORD = 'dummy-setup-passphrase';

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

/** 保護対象をフェイクのデータに登録するゲートウェイ */
const createFakeGateway = (data: FakeSetupData): ProtectedResourceGateway => {
	let count = 0;
	return {
		load: () => Promise.resolve({ resources: [...data.resources], accounts: [...data.accounts] }),
		register: (input: RegisterByUrlInput) => {
			const resource = protectedResource({
				...input,
				id: uuid(3000 + ++count),
				verificationStatus: 'unknown',
			});
			data.resources.push(resource);
			return Promise.resolve({ status: 'registered', resource });
		},
		changeProtectionMode: () => Promise.resolve({ status: 'not_found' }),
		remove: () => Promise.resolve({ status: 'not_found' }),
	};
};

const renderPage = (
	overrides: Partial<FakeSetupData> = {},
	locale: Locale = 'ja',
	configure?: (ports: ReturnType<typeof createFakeSetupPorts>['ports']) => void,
) => {
	const data = createFakeSetupData(overrides);
	const { ports, logger, sink } = createFakeSetupPorts(data);
	configure?.(ports);
	const service = createInitialSetupService({ ports, logger, now: () => Date.now() });
	const authSettings = createFakeAuthSettingsService();
	authSettings.getStatus.mockImplementation(() => Promise.resolve(data.auth));
	authSettings.registerPassword.mockImplementation(() => {
		data.auth = { passwordRegistered: true, remainingRecoveryCodes: DUMMY_CODES.length };
		return Promise.resolve({
			ok: true,
			recoveryCodes: {
				codes: DUMMY_CODES,
				issuedAt: '2026-01-01T00:00:00.000Z',
				invalidatedCount: 0,
			},
		});
	});
	const uiLogger = createFakeUiLogger();
	render(
		<I18nProvider locale={locale}>
			<InitialSetupPage
				service={service}
				authSettings={authSettings}
				protectedResources={createFakeGateway(data)}
				logger={uiLogger}
				timeZone="UTC"
			/>
		</I18nProvider>,
	);
	const events = () => sink.entries.map((entry) => entry.event);
	return { data, ports, authSettings, uiLogger, events };
};

const stepHeading = (name: string) => screen.findByRole('heading', { level: 2, name });

describe('初期セットアップ画面（UI-001）', () => {
	it('8工程を順に実行し、完了するまで COMPLETED を保存しない（FR-001、AC-082）', async () => {
		const user = userEvent.setup();
		const { data, authSettings, events } = renderPage({
			auth: { passwordRegistered: false, remainingRecoveryCodes: 0 },
			resources: [],
		});

		// 1. 製品概要
		await stepHeading('製品概要と保護範囲');
		expect(screen.getByText('工程 1 / 8')).toBeTruthy();
		expect(
			screen.getByText('セットアップがすべて完了するまで、保護機能は有効（ACTIVE）になりません。'),
		).toBeTruthy();
		expect(data.setupStatus).toBe('IN_PROGRESS');
		await user.click(screen.getByRole('button', { name: '次へ' }));

		// 2. 非対応経路と制約
		await stepHeading('保護できない操作経路と制約');
		expect(screen.getByText('Google Drive のスマートフォンアプリ')).toBeTruthy();
		await user.click(screen.getByRole('button', { name: '理解して次へ' }));

		// 3. アカウントの識別確認
		await stepHeading('操作するアカウントの確認');
		const accounts = await screen.findByRole('list', { name: '識別済みの Google アカウント' });
		expect(accounts.textContent).toContain(TEST_ACCOUNT.email);
		await user.click(
			screen.getByRole('button', { name: 'このアカウントで操作することを確認して次へ' }),
		);

		// 4. 認証方式の登録（パスキーは保留中のため無効）
		await stepHeading('認証方式の登録');
		expect(
			(screen.getByRole('button', { name: 'パスキーを登録' }) as HTMLButtonElement).disabled,
		).toBe(true);
		await user.type(await screen.findByLabelText('新しいパスワード'), PASSWORD);
		await user.type(screen.getByLabelText('新しいパスワード（確認）'), PASSWORD);
		await user.click(screen.getByRole('button', { name: 'パスワードを登録して次へ' }));
		expect(authSettings.registerPassword).toHaveBeenCalledWith({ newPassword: PASSWORD });

		// 5. リカバリーコードの発行（発行したコードを一度だけ表示する）
		await stepHeading('リカバリーコードの発行');
		const codes = await screen.findByRole('list', { name: 'リカバリーコード（10 個）' });
		expect(codes.textContent).toContain(DUMMY_CODES[0]);
		await user.click(screen.getByRole('button', { name: '控えたので閉じる' }));

		// 6. 保護対象の登録（未登録のままでは進めない）
		await stepHeading('保護対象の登録');
		expect(screen.queryByText(DUMMY_CODES[0] ?? '')).toBeNull();
		await user.click(await screen.findByRole('button', { name: '次へ' }));
		expect((await screen.findByRole('alert')).textContent).toContain(
			'保護対象が登録されていません',
		);
		await user.click(await screen.findByRole('button', { name: '保護対象を登録' }));
		await user.type(
			screen.getByRole('textbox', { name: 'Google Drive の URL' }),
			'https://drive.google.com/drive/folders/folder-new',
		);
		await user.click(screen.getByRole('button', { name: '登録する' }));
		await screen.findByText(/を未確認として登録しました/);
		expect(data.resources).toHaveLength(1);
		await user.click(screen.getByRole('button', { name: '次へ' }));

		// 7. 保護機能の動作確認
		await stepHeading('保護機能の動作確認');
		expect(data.setupStatus).toBe('IN_PROGRESS');
		await user.click(screen.getByRole('button', { name: '動作を確認' }));

		// 8. ログ保存の動作確認
		await stepHeading('ログ保存の動作確認');
		expect(data.setupStatus).toBe('IN_PROGRESS');
		await user.click(screen.getByRole('button', { name: '動作を確認' }));

		await screen.findByRole('heading', { name: '初期セットアップは完了しています' });
		expect(screen.getByText('セットアップが完了しました。保護機能が有効になります。')).toBeTruthy();
		expect(data.setupStatus).toBe('COMPLETED');
		expect(events()).toContain(SETUP_EVENTS.started);
		expect(events()).toContain(SETUP_EVENTS.stepFailed);
		expect(events().filter((event) => event === SETUP_EVENTS.stepCompleted)).toHaveLength(8);
		expect(events().at(-1)).toBe(SETUP_EVENTS.completed);
	});

	it('工程の見出しにフォーカスを移し、工程一覧で現在の工程を示す', async () => {
		const user = userEvent.setup();
		renderPage();
		await stepHeading('製品概要と保護範囲');
		await user.click(screen.getByRole('button', { name: '次へ' }));
		const heading = await stepHeading('保護できない操作経路と制約');
		expect(document.activeElement).toBe(heading);
		const steps = screen.getByRole('navigation', { name: 'セットアップの工程' });
		const current = steps.querySelector('[aria-current="step"]');
		expect(current?.textContent).toContain('保護できない操作経路と制約');
		expect(steps.textContent).toContain('（完了）');
	});

	it('中断して記録し、「続きから再開」で同じ工程から再開できる', async () => {
		const user = userEvent.setup();
		const { data, events } = renderPage();
		await stepHeading('製品概要と保護範囲');
		await user.click(screen.getByRole('button', { name: '次へ' }));
		await stepHeading('保護できない操作経路と制約');

		await user.click(screen.getByRole('button', { name: '中断する' }));
		await screen.findByRole('heading', { name: 'セットアップを中断しました' });
		expect(data.progress).toMatchObject({ completedSteps: ['OVERVIEW'], interrupted: true });
		expect(data.setupStatus).toBe('IN_PROGRESS');

		await user.click(screen.getByRole('button', { name: '続きから再開' }));
		await stepHeading('保護できない操作経路と制約');
		expect(screen.getByText('前回の続きから再開しました。')).toBeTruthy();
		expect(events()).toEqual(
			expect.arrayContaining([SETUP_EVENTS.interrupted, SETUP_EVENTS.resumed]),
		);
	});

	it('リカバリーコードの工程から再開した場合は、控え済みとして進むか再発行できる', async () => {
		const user = userEvent.setup();
		const { authSettings } = renderPage({
			setupStatus: 'IN_PROGRESS',
			progress: {
				completedSteps: ['OVERVIEW', 'UNSUPPORTED_PATHS', 'ACCOUNT', 'AUTH_METHOD'],
				interrupted: true,
				updatedAt: '2026-01-01T00:00:00.000Z',
			},
		});
		await stepHeading('リカバリーコードの発行');
		expect(screen.getByText(/リカバリーコードは発行時にだけ表示されます/)).toBeTruthy();

		await user.type(screen.getByLabelText('現在のパスワード'), PASSWORD);
		await user.click(screen.getByRole('button', { name: '認証して再発行' }));
		expect(authSettings.reissueRecoveryCodes).toHaveBeenCalledWith({ currentPassword: PASSWORD });
		await screen.findByRole('list', { name: 'リカバリーコード（10 個）' });
		await user.click(screen.getByRole('button', { name: '控えたので閉じる' }));
		await stepHeading('保護対象の登録');
	});

	it('識別済みのアカウントがない場合は確認ボタンを無効にし、Drive を開くよう案内する', async () => {
		renderPage({
			accounts: [],
			setupStatus: 'IN_PROGRESS',
			progress: {
				completedSteps: ['OVERVIEW', 'UNSUPPORTED_PATHS'],
				interrupted: false,
				updatedAt: '2026-01-01T00:00:00.000Z',
			},
		});
		await stepHeading('操作するアカウントの確認');
		expect(await screen.findByText(/識別済みのアカウントはまだありません/)).toBeTruthy();
		expect(
			(
				screen.getByRole('button', {
					name: 'このアカウントで操作することを確認して次へ',
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
	});

	it('進行状態を読み込めない場合はエラーコードを表示し、再読み込みできる', async () => {
		const user = userEvent.setup();
		renderPage({}, 'ja', (ports) => {
			ports.loadSetupStatus.mockRejectedValueOnce(new Error('storage unavailable'));
		});
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('STORAGE_READ_FAILED');
		expect(alert.textContent).toContain('保護機能は有効になっていません');

		await user.click(screen.getByRole('button', { name: '再読み込み' }));
		await stepHeading('製品概要と保護範囲');
	});

	it('完了済みなら完了を表示し、工程を表示しない', async () => {
		renderPage({ setupStatus: 'COMPLETED' });
		await screen.findByRole('heading', { name: '初期セットアップは完了しています' });
		expect(screen.queryByRole('button', { name: '中断する' })).toBeNull();
	});

	it('英語で表示できる', async () => {
		renderPage({}, 'en');
		await stepHeading('Overview and protection scope');
		expect(screen.getByRole('button', { name: 'Pause setup' })).toBeTruthy();
	});
});
