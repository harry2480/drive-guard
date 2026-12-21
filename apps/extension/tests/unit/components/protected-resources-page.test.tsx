// @vitest-environment happy-dom
import { I18nProvider } from '@/src/components/i18n-provider';
import {
	PROTECTED_RESOURCE_UI_EVENTS,
	ProtectedResourcesPage,
} from '@/src/components/protected-resources-page';
import type { Locale } from '@/src/i18n/locale';
import type { Logger } from '@/src/logging/logger';
import type {
	ProtectedResourceChangeOutcome,
	ProtectedResourceGateway,
	ProtectedResourceOverview,
	RegisterByUrlInput,
	RequestProtectedResourceAuthorization,
} from '@/src/operations/protected-resource-gateway';
import type { SettingsChangeAuthorization } from '@/src/operations/settings-change-gate';
import type { ProtectionMode } from '@/src/schemas/enums';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logEntry } from '../helpers/log-entry-fixture';
import { protectedResource, uuid } from '../helpers/storage-test-setup';

type LogFn = Pick<Logger, 'log'>;

const createFakeLogger = () => ({ log: vi.fn<LogFn['log']>().mockResolvedValue(logEntry(999)) });

const account = (id: string, email: string): GoogleAccount => ({
	id,
	email,
	displayName: null,
	firstSeenAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: null,
	identificationStatus: 'identified',
});

const ACCOUNTS = [
	account('account-1', 'alice@example.com'),
	account('account-2', 'bob@example.com'),
];

const AUTHORIZATION: SettingsChangeAuthorization = { grantId: uuid(7001), binding: {} };

/**
 * メモリ上の保護対象を扱うフェイク。解除と縮小（recursive → self）は認証許可を渡した場合だけ適用する。
 * 受け取った呼び出しを calls に記録する
 */
class FakeGateway implements ProtectedResourceGateway {
	resources: ProtectedResource[];
	accounts: GoogleAccount[];
	loadFailure: unknown = null;
	changeFailure: unknown = null;
	readonly calls: { method: string; authorization?: SettingsChangeAuthorization | null }[] = [];
	private idCount = 5000;

	constructor(resources: ProtectedResource[] = [], accounts: GoogleAccount[] = ACCOUNTS) {
		this.resources = resources;
		this.accounts = accounts;
	}

	async load(): Promise<ProtectedResourceOverview> {
		if (this.loadFailure !== null) throw this.loadFailure;
		return { resources: [...this.resources], accounts: [...this.accounts] };
	}

	async register(input: RegisterByUrlInput): Promise<ProtectedResourceChangeOutcome> {
		this.calls.push({ method: 'register' });
		if (this.changeFailure !== null) throw this.changeFailure;
		const existing = this.resources.find(
			(resource) =>
				resource.accountId === input.accountId &&
				resource.resourceType === input.resourceType &&
				resource.resourceId === input.resourceId,
		);
		if (existing !== undefined) return { status: 'duplicate', existing };
		const resource = protectedResource({
			...input,
			id: uuid(++this.idCount),
			verificationStatus: 'unknown',
			lastVerifiedAt: null,
			ancestorsComplete: false,
			ancestorsRecordedAt: null,
		});
		this.resources.push(resource);
		return { status: 'registered', resource };
	}

	async changeProtectionMode(
		id: string,
		protectionMode: ProtectionMode,
		authorization: SettingsChangeAuthorization | null,
	): Promise<ProtectedResourceChangeOutcome> {
		this.calls.push({ method: 'changeProtectionMode', authorization });
		if (this.changeFailure !== null) throw this.changeFailure;
		const index = this.resources.findIndex((resource) => resource.id === id);
		const current = this.resources[index];
		if (current === undefined) return { status: 'not_found' };
		if (
			current.protectionMode === 'recursive' &&
			protectionMode === 'self' &&
			authorization === null
		) {
			return {
				status: 'auth_required',
				operationType: 'REDUCE_PROTECTION',
				scope: { accountId: current.accountId, resourceIds: [current.resourceId] },
			};
		}
		const resource = { ...current, protectionMode, updatedAt: '2026-03-01T00:00:00.000Z' };
		this.resources[index] = resource;
		return { status: 'updated', resource };
	}

	async remove(
		id: string,
		authorization: SettingsChangeAuthorization | null,
	): Promise<ProtectedResourceChangeOutcome> {
		this.calls.push({ method: 'remove', authorization });
		if (this.changeFailure !== null) throw this.changeFailure;
		const current = this.resources.find((resource) => resource.id === id);
		if (current === undefined) return { status: 'not_found' };
		if (authorization === null) {
			return {
				status: 'auth_required',
				operationType: 'REMOVE_PROTECTION',
				scope: { accountId: current.accountId, resourceIds: [current.resourceId] },
			};
		}
		this.resources = this.resources.filter((resource) => resource.id !== id);
		return { status: 'removed', resource: current };
	}
}

const sampleResources = () => [
	protectedResource({
		id: uuid(1),
		displayName: '経理フォルダ',
		resourceId: 'folder-a',
		verificationStatus: 'verified',
		lastVerifiedAt: '2026-01-01T00:30:15.000Z',
		ancestorIds: ['root-1'],
		ancestorsComplete: true,
		ancestorsRecordedAt: '2026-01-01T00:30:15.000Z',
	}),
	protectedResource({
		id: uuid(2),
		displayName: '契約書.pdf',
		resourceId: 'file-b',
		resourceType: 'file',
		protectionMode: 'self',
		accountId: 'account-2',
		verificationStatus: 'unavailable',
		lastVerifiedAt: null,
	}),
];

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderPage(
	gateway: ProtectedResourceGateway,
	{
		logger = createFakeLogger(),
		requestAuthorization,
		locale = 'ja',
	}: {
		logger?: LogFn;
		requestAuthorization?: RequestProtectedResourceAuthorization;
		locale?: Locale;
	} = {},
) {
	render(
		<I18nProvider locale={locale}>
			<ProtectedResourcesPage
				gateway={gateway}
				logger={logger}
				requestAuthorization={requestAuthorization}
				timeZone="Asia/Tokyo"
			/>
		</I18nProvider>,
	);
	return { logger };
}

const rows = () => screen.getAllByRole('row').slice(1);
const rowNames = () => rows().map((row) => within(row).getByRole('rowheader').textContent);

const openDetail = async (name: string) => {
	await userEvent.click(await screen.findByRole('button', { name: `「${name}」の詳細を表示` }));
	return screen.findByRole('heading', { name: '保護対象の詳細' });
};

describe('保護対象管理画面（UI-004〜006）', () => {
	describe('一覧（UI-004）', () => {
		it('名前・種別・アカウント・保護方式・確認状態・最終確認日時を表示する', async () => {
			renderPage(new FakeGateway(sampleResources()));
			const table = await screen.findByRole('table', { name: '保護対象一覧' });
			const headers = within(table)
				.getAllByRole('columnheader')
				.map((header) => header.textContent);
			expect(headers).toEqual([
				'名前',
				'種別',
				'アカウント',
				'保護方式',
				'確認状態',
				'最終確認日時',
				'詳細',
			]);
			const [contract, folder] = rows();
			expect(within(folder!).getByRole('rowheader')?.textContent).toContain('経理フォルダ');
			expect(folder?.textContent).toContain('フォルダ');
			expect(folder?.textContent).toContain('alice@example.com');
			expect(folder?.textContent).toContain('階層（配下をすべて含む）');
			expect(folder?.textContent).toContain('確認済み');
			expect(folder?.textContent).toContain('2026/01/01 09:30:15');
			expect(contract?.textContent).toContain('確認できません');
			expect(contract?.textContent).toContain('まだ確認されていません');
			expect(screen.getByText('2 件を表示しています（登録数 2 件）。')).toBeTruthy();
		});

		it('検索と種別・アカウント・保護方式で絞り込める', async () => {
			renderPage(new FakeGateway(sampleResources()));
			await screen.findByRole('table');

			await userEvent.type(screen.getByRole('searchbox', { name: 'フリーワード' }), '経理');
			expect(rowNames()).toEqual(['経理フォルダ']);

			await userEvent.click(screen.getByRole('button', { name: '条件をクリア' }));
			await userEvent.selectOptions(screen.getByRole('combobox', { name: '種別' }), 'file');
			expect(rowNames()).toEqual(['契約書.pdf']);

			await userEvent.click(screen.getByRole('button', { name: '条件をクリア' }));
			await userEvent.selectOptions(
				screen.getByRole('combobox', { name: 'アカウント' }),
				'account-1',
			);
			expect(rowNames()).toEqual(['経理フォルダ']);

			await userEvent.click(screen.getByRole('button', { name: '条件をクリア' }));
			await userEvent.selectOptions(screen.getByRole('combobox', { name: '保護方式' }), 'self');
			expect(rowNames()).toEqual(['契約書.pdf']);

			await userEvent.type(screen.getByRole('searchbox', { name: 'フリーワード' }), '該当なし');
			expect(screen.queryByRole('table')).toBeNull();
			expect(screen.getByText('条件に一致する保護対象はありません。')).toBeTruthy();
		});

		it('保護対象がなければその旨を表示する', async () => {
			renderPage(new FakeGateway([]));
			expect(await screen.findByText('保護対象はまだ登録されていません。')).toBeTruthy();
		});

		it('取得に失敗した場合はエラーを表示して記録し、再読み込みできる', async () => {
			const gateway = new FakeGateway(sampleResources());
			gateway.loadFailure = new Error('IndexedDB を開けません');
			const { logger } = renderPage(gateway);
			const alert = await screen.findByRole('alert');
			expect(alert?.textContent).toContain('STORAGE_READ_FAILED');
			expect(alert?.textContent).toContain('保護設定は変更されていません');
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({
					event: PROTECTED_RESOURCE_UI_EVENTS.loadFailed,
					result: 'FAILURE',
					errorCode: 'STORAGE_READ_FAILED',
				}),
			);

			gateway.loadFailure = null;
			await userEvent.click(within(alert).getByRole('button', { name: '再読み込み' }));
			expect(await screen.findByRole('table')).toBeTruthy();
		});

		it('英語に切り替えると英語で表示する', async () => {
			renderPage(new FakeGateway(sampleResources()), { locale: 'en' });
			expect(await screen.findByRole('table', { name: 'Protected resources' })).toBeTruthy();
			expect(screen.getByRole('button', { name: 'Add protected resource' })).toBeTruthy();
		});
	});

	describe('登録（UI-005、FR-002）', () => {
		const openRegister = async () => {
			await userEvent.click(await screen.findByRole('button', { name: '保護対象を登録' }));
			return screen.getByRole('textbox', { name: 'Google Drive の URL' });
		};

		it('URL から未確認として登録し、Drive 上で確認・祖先記録されることを示す', async () => {
			const gateway = new FakeGateway([]);
			renderPage(gateway);
			const urlInput = await openRegister();
			expect(screen.getByText(/URL から登録した対象は「未確認」として登録されます/)).toBeTruthy();

			await userEvent.type(urlInput, 'https://drive.google.com/drive/u/1/folders/folder-new');
			expect(screen.getByText('読み取ったリソースID: folder-new')).toBeTruthy();
			// フォルダの URL は共有ドライブと区別できないため種別を選べる
			const typeSelect = screen.getByRole('combobox', { name: '種別' });
			expect(
				within(typeSelect)
					.getAllByRole('option')
					.map((option) => option.textContent),
			).toEqual(['フォルダ', '共有ドライブ']);
			await userEvent.selectOptions(screen.getByRole('combobox', { name: '保護方式' }), 'self');
			await userEvent.selectOptions(
				screen.getByRole('combobox', { name: 'Google アカウント' }),
				'account-2',
			);
			await userEvent.type(
				screen.getByRole('textbox', { name: '表示名（任意）' }),
				'新しいフォルダ',
			);
			await userEvent.click(screen.getByRole('button', { name: '登録する' }));

			expect(
				await screen.findByText(
					'「新しいフォルダ」を未確認として登録しました。Google Drive 上で表示された時点で確認と祖先フォルダ情報の記録を行います。',
				),
			).toBeTruthy();
			expect(gateway.resources).toEqual([
				expect.objectContaining({
					accountId: 'account-2',
					resourceType: 'folder',
					resourceId: 'folder-new',
					protectionMode: 'self',
					displayName: '新しいフォルダ',
				}),
			]);
			// 登録後は詳細を表示し、未確認であることを示す
			expect(await screen.findByRole('heading', { name: '保護対象の詳細' })).toBeTruthy();
			expect(screen.getAllByText('未確認').length).toBeGreaterThan(0);
		});

		it('ファイルの URL は種別・保護方式を固定する', async () => {
			renderPage(new FakeGateway([]));
			const urlInput = await openRegister();
			await userEvent.type(urlInput, 'https://docs.google.com/document/d/doc-1/edit');
			expect(
				(screen.getByRole('combobox', { name: '種別' }) as HTMLSelectElement | HTMLButtonElement)
					.disabled,
			).toBe(true);
			expect((screen.getByRole('combobox', { name: '種別' }) as HTMLSelectElement).value).toBe(
				'file',
			);
			expect((screen.getByRole('combobox', { name: '保護方式' }) as HTMLSelectElement).value).toBe(
				'self',
			);
		});

		it('識別できない URL は登録せず理由を表示する', async () => {
			const gateway = new FakeGateway([]);
			renderPage(gateway);
			const urlInput = await openRegister();
			await userEvent.type(urlInput, 'https://drive.google.com/open?id=abc');
			expect(screen.getByRole('alert')?.textContent).toContain(
				'この URL からはリソースを特定できません',
			);
			await userEvent.click(screen.getByRole('button', { name: '登録する' }));
			expect(gateway.calls).toEqual([]);
		});

		it('URL が空のまま登録しようとすると入力を求める', async () => {
			const gateway = new FakeGateway([]);
			renderPage(gateway);
			await openRegister();
			await userEvent.click(screen.getByRole('button', { name: '登録する' }));
			expect(screen.getByRole('alert')?.textContent).toContain('URL として読み取れません');
			expect(gateway.calls).toEqual([]);
		});

		it('識別済みのアカウントがなければ登録できない', async () => {
			renderPage(new FakeGateway([], []));
			await openRegister();
			expect(screen.getByRole('alert')?.textContent).toContain(
				'識別済みの Google アカウントがありません',
			);
			expect(
				(screen.getByRole('button', { name: '登録する' }) as HTMLSelectElement | HTMLButtonElement)
					.disabled,
			).toBe(true);
		});

		it('重複登録は登録済みであることを示し、既存の保護対象を開ける', async () => {
			renderPage(new FakeGateway(sampleResources()));
			const urlInput = await openRegister();
			await userEvent.type(urlInput, 'https://drive.google.com/drive/folders/folder-a');
			await userEvent.click(screen.getByRole('button', { name: '登録する' }));
			const alert = await screen.findByRole('alert');
			expect(alert?.textContent).toContain('この対象は既に登録されています。');
			await userEvent.click(
				within(alert).getByRole('button', { name: '登録済みの保護対象を表示' }),
			);
			expect(await screen.findByRole('heading', { name: '保護対象の詳細' })).toBeTruthy();
			expect(screen.getByText('経理フォルダ')).toBeTruthy();
		});

		it('登録に失敗した場合はエラーコードを表示して記録する', async () => {
			const gateway = new FakeGateway([]);
			gateway.changeFailure = new Error('書き込み失敗');
			const { logger } = renderPage(gateway);
			const urlInput = await openRegister();
			await userEvent.type(urlInput, 'https://drive.google.com/file/d/file-9/view');
			await userEvent.click(screen.getByRole('button', { name: '登録する' }));
			const alert = await screen.findByRole('alert');
			expect(alert?.textContent).toContain('STORAGE_WRITE_FAILED');
			expect(alert?.textContent).toContain('保護設定は変更されていません');
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({
					event: PROTECTED_RESOURCE_UI_EVENTS.changeFailed,
					result: 'FAILURE',
					errorCode: 'STORAGE_WRITE_FAILED',
				}),
			);
		});

		it('キャンセルすると一覧に戻る', async () => {
			renderPage(new FakeGateway(sampleResources()));
			await openRegister();
			await userEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
			expect(await screen.findByRole('table')).toBeTruthy();
		});
	});

	describe('詳細（UI-006）', () => {
		it('最終確認日時・祖先情報・Google Drive で開くリンクを表示する', async () => {
			renderPage(new FakeGateway(sampleResources()));
			await openDetail('経理フォルダ');
			expect(screen.getByText('folder-a')).toBeTruthy();
			expect(screen.getByText('記録済み（1 件）')).toBeTruthy();
			expect(screen.getAllByText(/2026\/01\/01 09:30:15/).length).toBeGreaterThan(0);
			const link = screen.getByRole('link', { name: 'Google Drive で開く（新しいタブ）' });
			expect(link.getAttribute('href')).toBe('https://drive.google.com/drive/folders/folder-a');
			expect(link.getAttribute('target')).toBe('_blank');
			expect(link.getAttribute('rel')).toBe('noopener noreferrer');
			expect(screen.getByText('保護判定に影響する問題は見つかっていません。')).toBeTruthy();
		});

		it('保護判定に影響する状態（確認できない・祖先未記録）を表示する', async () => {
			renderPage(new FakeGateway(sampleResources()));
			await openDetail('契約書.pdf');
			const issues = screen.getByRole('region', { name: '保護判定に関する状態' });
			expect(issues?.textContent).toContain('Google Drive 上で確認できません');
			expect(issues?.textContent).toContain('祖先フォルダの情報が記録されていません');
			expect(screen.getByRole('link', { name: /Google Drive で開く/ }).getAttribute('href')).toBe(
				'https://drive.google.com/file/d/file-b/view',
			);
			// ファイルの保護方式は変更できない
			expect(screen.getByText('この種別の保護方式は変更できません。')).toBeTruthy();
		});

		it('一覧に戻れる', async () => {
			renderPage(new FakeGateway(sampleResources()));
			await openDetail('経理フォルダ');
			await userEvent.click(screen.getByRole('button', { name: '保護対象一覧に戻る' }));
			expect(await screen.findByRole('table')).toBeTruthy();
		});
	});

	describe('保護方式の変更（#47 の認証）', () => {
		it('階層から単体への変更は追加認証を経て適用する', async () => {
			const gateway = new FakeGateway(sampleResources());
			const requestAuthorization = vi
				.fn<RequestProtectedResourceAuthorization>()
				.mockResolvedValue(AUTHORIZATION);
			renderPage(gateway, { requestAuthorization });
			await openDetail('経理フォルダ');
			await userEvent.selectOptions(screen.getByRole('combobox', { name: '保護方式' }), 'self');
			await userEvent.click(screen.getByRole('button', { name: '保護方式を変更' }));

			expect(await screen.findByText('保護方式を変更しました。')).toBeTruthy();
			expect(requestAuthorization).toHaveBeenCalledWith({
				operationType: 'REDUCE_PROTECTION',
				scope: { accountId: 'account-1', resourceIds: ['folder-a'] },
				resource: expect.objectContaining({ id: uuid(1) }),
			});
			expect(gateway.calls).toEqual([
				{ method: 'changeProtectionMode', authorization: null },
				{ method: 'changeProtectionMode', authorization: AUTHORIZATION },
			]);
			expect(gateway.resources[0]?.protectionMode).toBe('self');
		});

		it('単体から階層への変更は追加認証なしで適用する', async () => {
			const resources = sampleResources();
			resources[0] = { ...resources[0]!, protectionMode: 'self' };
			const gateway = new FakeGateway(resources);
			const requestAuthorization = vi.fn<RequestProtectedResourceAuthorization>();
			renderPage(gateway, { requestAuthorization });
			await openDetail('経理フォルダ');
			await userEvent.selectOptions(
				screen.getByRole('combobox', { name: '保護方式' }),
				'recursive',
			);
			await userEvent.click(screen.getByRole('button', { name: '保護方式を変更' }));
			expect(await screen.findByText('保護方式を変更しました。')).toBeTruthy();
			expect(requestAuthorization).not.toHaveBeenCalled();
		});

		it('追加認証がキャンセルされた場合は変更しない', async () => {
			const gateway = new FakeGateway(sampleResources());
			const { logger } = renderPage(gateway, {
				requestAuthorization: vi
					.fn<RequestProtectedResourceAuthorization>()
					.mockResolvedValue(null),
			});
			await openDetail('経理フォルダ');
			await userEvent.selectOptions(screen.getByRole('combobox', { name: '保護方式' }), 'self');
			await userEvent.click(screen.getByRole('button', { name: '保護方式を変更' }));
			expect(
				await screen.findByText('追加認証が完了しなかったため、変更していません。'),
			).toBeTruthy();
			expect(gateway.resources[0]?.protectionMode).toBe('recursive');
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({
					event: PROTECTED_RESOURCE_UI_EVENTS.authNotCompleted,
					result: 'CANCELLED',
				}),
			);
		});
	});

	describe('解除（#47 の認証必須）', () => {
		it('追加認証を経て解除し、一覧に戻る', async () => {
			const gateway = new FakeGateway(sampleResources());
			const requestAuthorization = vi
				.fn<RequestProtectedResourceAuthorization>()
				.mockResolvedValue(AUTHORIZATION);
			renderPage(gateway, { requestAuthorization });
			await openDetail('経理フォルダ');
			await userEvent.click(screen.getByRole('button', { name: '保護を解除' }));

			expect(await screen.findByText('「経理フォルダ」の保護を解除しました。')).toBeTruthy();
			expect(requestAuthorization).toHaveBeenCalledWith(
				expect.objectContaining({ operationType: 'REMOVE_PROTECTION' }),
			);
			expect(gateway.calls.map((call) => call.authorization)).toEqual([null, AUTHORIZATION]);
			expect(await screen.findByRole('table')).toBeTruthy();
			expect(rowNames()).toEqual(['契約書.pdf']);
		});

		it('追加認証を開始できない場合は解除しない（Fail Closed）', async () => {
			const gateway = new FakeGateway(sampleResources());
			renderPage(gateway);
			await openDetail('経理フォルダ');
			await userEvent.click(screen.getByRole('button', { name: '保護を解除' }));
			expect(
				await screen.findByText('追加認証を開始できなかったため、変更していません。'),
			).toBeTruthy();
			expect(gateway.resources).toHaveLength(2);
			expect(gateway.calls).toEqual([{ method: 'remove', authorization: null }]);
		});

		it('認証許可が拒否された場合はエラーコードを表示し、解除しない', async () => {
			const gateway = new FakeGateway(sampleResources());
			gateway.remove = vi
				.fn<ProtectedResourceGateway['remove']>()
				.mockImplementation(async (id, authorization) =>
					authorization === null
						? {
								status: 'auth_required',
								operationType: 'REMOVE_PROTECTION',
								scope: { accountId: 'account-1', resourceIds: [id] },
							}
						: { status: 'rejected', errorCode: 'GRANT_EXPIRED' },
				);
			renderPage(gateway, {
				requestAuthorization: vi
					.fn<RequestProtectedResourceAuthorization>()
					.mockResolvedValue(AUTHORIZATION),
			});
			await openDetail('経理フォルダ');
			await userEvent.click(screen.getByRole('button', { name: '保護を解除' }));
			const alert = await screen.findByRole('alert');
			expect(alert?.textContent).toContain('GRANT_EXPIRED');
			expect(alert?.textContent).toContain('変更は適用されていません。');
			expect(gateway.resources).toHaveLength(2);
		});

		it('追加認証の開始に失敗した場合はエラーを表示して記録する', async () => {
			const gateway = new FakeGateway(sampleResources());
			const { logger } = renderPage(gateway, {
				requestAuthorization: vi
					.fn<RequestProtectedResourceAuthorization>()
					.mockRejectedValue(new Error('認証画面を開けません')),
			});
			await openDetail('経理フォルダ');
			await userEvent.click(screen.getByRole('button', { name: '保護を解除' }));
			expect((await screen.findByRole('alert'))?.textContent).toContain(
				'保護設定は変更されていません',
			);
			expect(gateway.resources).toHaveLength(2);
			expect(logger.log).toHaveBeenCalledWith(
				expect.objectContaining({
					event: PROTECTED_RESOURCE_UI_EVENTS.changeFailed,
					accountId: 'account-1',
					resourceIds: ['folder-a'],
				}),
			);
		});

		it('対象が見つからない場合は一覧を更新する', async () => {
			const gateway = new FakeGateway(sampleResources());
			renderPage(gateway, {
				requestAuthorization: vi
					.fn<RequestProtectedResourceAuthorization>()
					.mockResolvedValue(AUTHORIZATION),
			});
			await openDetail('経理フォルダ');
			gateway.resources = gateway.resources.filter((resource) => resource.id !== uuid(1));
			await userEvent.click(screen.getByRole('button', { name: '保護を解除' }));
			expect(
				await screen.findByText(
					'対象の保護対象が見つかりませんでした。一覧を最新の状態に更新しました。',
				),
			).toBeTruthy();
			expect(await screen.findByRole('table')).toBeTruthy();
			expect(rowNames()).toEqual(['契約書.pdf']);
		});
	});
});
