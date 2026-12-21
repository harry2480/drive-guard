import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createInitialSetupService,
	type InitialSetupService,
	SETUP_EVENTS,
} from '@/src/operations/initial-setup-service';
import { SETUP_STEPS, type SetupStep } from '@/src/storage/setup-progress-store';
import {
	createFakeSetupData,
	createFakeSetupPorts,
	type FakeSetupData,
} from '../helpers/fake-initial-setup';

afterEach(() => {
	vi.restoreAllMocks();
});

const setup = (overrides: Partial<FakeSetupData> = {}) => {
	const data = createFakeSetupData(overrides);
	const fake = createFakeSetupPorts(data);
	const create = () =>
		createInitialSetupService({
			ports: fake.ports,
			logger: fake.logger,
			now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		});
	const events = () => fake.sink.entries.map((entry) => entry.event);
	const logsOf = (event: string) => fake.sink.entries.filter((entry) => entry.event === event);
	return { data, ...fake, service: create(), create, events, logsOf };
};

/** 指定した工程の手前まで順に完了させる */
const advanceTo = async (service: InitialSetupService, target: SetupStep) => {
	for (const step of SETUP_STEPS) {
		if (step === target) return;
		const result = await service.completeStep(step);
		if (!result.ok) throw new Error(`${step} を完了できませんでした: ${result.reason}`);
	}
};

describe('createInitialSetupService', () => {
	describe('open（開始）', () => {
		it('未開始なら IN_PROGRESS にして工程1から始め、開始と工程の開始を記録する', async () => {
			const { service, data, events, logsOf } = setup();
			expect(await service.open()).toEqual({
				status: 'in_progress',
				currentStep: 'OVERVIEW',
				completedSteps: [],
				resumed: false,
			});
			expect(data.setupStatus).toBe('IN_PROGRESS');
			expect(data.progress).toMatchObject({ completedSteps: [], interrupted: false });
			expect(events()).toEqual([SETUP_EVENTS.started, SETUP_EVENTS.stepStarted]);
			expect(logsOf(SETUP_EVENTS.stepStarted)[0]).toMatchObject({
				result: 'STARTED',
				context: { step: 'OVERVIEW', stepNumber: 1, totalSteps: 8 },
			});
		});

		it('完了済みなら完了として返し、何も記録・保存しない', async () => {
			const { service, ports, events } = setup({ setupStatus: 'COMPLETED' });
			expect(await service.open()).toEqual({ status: 'completed' });
			expect(ports.saveSetupStatus).not.toHaveBeenCalled();
			expect(events()).toEqual([]);
		});

		it('進行状態を読み込めない場合は失敗を記録して reject する', async () => {
			const { service, ports, logsOf } = setup();
			ports.loadSetupStatus.mockRejectedValueOnce(new Error('storage unavailable'));
			await expect(service.open()).rejects.toThrow('storage unavailable');
			expect(logsOf(SETUP_EVENTS.openFailed)[0]).toMatchObject({
				level: 'ERROR',
				result: 'FAILURE',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});
	});

	describe('completeStep（工程の実行）', () => {
		it('8工程を順に完了し、最後の工程の後でだけ COMPLETED を保存する（AC-082）', async () => {
			const { service, data, logsOf } = setup();
			await service.open();
			for (const [index, step] of SETUP_STEPS.entries()) {
				expect(data.setupStatus).toBe('IN_PROGRESS');
				const result = await service.completeStep(step);
				expect(result.ok).toBe(true);
				if (index < SETUP_STEPS.length - 1) {
					expect(result).toMatchObject({
						session: {
							currentStep: SETUP_STEPS[index + 1],
							completedSteps: SETUP_STEPS.slice(0, index + 1),
						},
					});
				}
			}
			expect(data.setupStatus).toBe('COMPLETED');
			expect(logsOf(SETUP_EVENTS.stepCompleted).map((entry) => entry.context.step)).toEqual([
				...SETUP_STEPS,
			]);
			expect(logsOf(SETUP_EVENTS.completed)).toHaveLength(1);
			expect(logsOf(SETUP_EVENTS.logCheck)).toHaveLength(1);
		});

		it('現在の工程以外は実行せず、失敗として記録する', async () => {
			const { service, data, logsOf } = setup();
			await service.open();
			expect(await service.completeStep('ACCOUNT')).toMatchObject({
				ok: false,
				reason: 'NOT_CURRENT_STEP',
			});
			expect(data.progress?.completedSteps).toEqual([]);
			expect(logsOf(SETUP_EVENTS.stepFailed)[0]).toMatchObject({
				result: 'FAILURE',
				context: { step: 'ACCOUNT', reason: 'NOT_CURRENT_STEP' },
			});
		});

		it.each([
			['ACCOUNT', { accounts: [] }, 'NO_IDENTIFIED_ACCOUNT', 'ACCOUNT_UNRESOLVED'],
			[
				'AUTH_METHOD',
				{ auth: { passwordRegistered: false, remainingRecoveryCodes: 0 } },
				'PASSWORD_NOT_REGISTERED',
				'AUTHENTICATOR_UNAVAILABLE',
			],
			[
				'RECOVERY_CODES',
				{ auth: { passwordRegistered: true, remainingRecoveryCodes: 0 } },
				'NO_RECOVERY_CODES',
				'RECOVERY_CODE_INVALID',
			],
			['PROTECTED_RESOURCES', { resources: [] }, 'NO_PROTECTED_RESOURCE', 'PROTECTION_UNKNOWN'],
			[
				'PROTECTION_CHECK',
				{ extensionState: 'ERROR' },
				'EXTENSION_STATE_NOT_READY',
				'PROTECTION_UNKNOWN',
			],
		] as const)(
			'工程 %s の完了条件を満たさない場合は先へ進まず、失敗理由を記録する',
			async (step, broken, reason, errorCode) => {
				const { service, data, logsOf } = setup();
				await service.open();
				await advanceTo(service, step);
				Object.assign(data, broken);
				expect(await service.completeStep(step)).toEqual({ ok: false, reason, errorCode });
				expect(data.progress?.completedSteps).not.toContain(step);
				expect(data.setupStatus).toBe('IN_PROGRESS');
				expect(logsOf(SETUP_EVENTS.stepFailed).at(-1)).toMatchObject({
					level: 'WARN',
					errorCode,
					context: { step, reason },
				});
			},
		);

		it('記録したログを読み戻せない場合はログ保存の確認を失敗にする', async () => {
			const { service, ports, data } = setup();
			await service.open();
			await advanceTo(service, 'LOG_CHECK');
			ports.findLogEvents.mockResolvedValueOnce([]);
			expect(await service.completeStep('LOG_CHECK')).toEqual({
				ok: false,
				reason: 'LOG_NOT_PERSISTED',
				errorCode: 'LOG_PERSIST_FAILED',
			});
			expect(data.setupStatus).toBe('IN_PROGRESS');
		});

		it('ログを保存できない場合は工程を完了にしない', async () => {
			const { service, sink, data } = setup();
			await service.open();
			sink.failing = true;
			vi.spyOn(console, 'error').mockImplementation(() => undefined);
			expect(await service.completeStep('OVERVIEW')).toEqual({
				ok: false,
				reason: 'LOG_NOT_PERSISTED',
				errorCode: 'LOG_PERSIST_FAILED',
			});
			expect(data.progress?.completedSteps).toEqual([]);
		});

		it('確認に必要なデータを読めない場合は失敗として記録する', async () => {
			const { service, ports, logsOf } = setup();
			await service.open();
			await advanceTo(service, 'ACCOUNT');
			ports.listAccounts.mockRejectedValueOnce(new Error('db unavailable'));
			expect(await service.completeStep('ACCOUNT')).toMatchObject({
				ok: false,
				reason: 'CHECK_FAILED',
				errorCode: 'STORAGE_READ_FAILED',
			});
			expect(logsOf(SETUP_EVENTS.stepFailed).at(-1)).toMatchObject({
				level: 'ERROR',
				errorMessage: expect.stringContaining('db unavailable'),
			});
		});

		it('完了前に保存されたデータで再確認し、条件を満たさなければ COMPLETED にしない（Fail Closed）', async () => {
			const { service, data, logsOf } = setup();
			await service.open();
			await advanceTo(service, 'LOG_CHECK');
			data.auth = { passwordRegistered: false, remainingRecoveryCodes: 0 };
			expect(await service.completeStep('LOG_CHECK')).toMatchObject({
				ok: false,
				reason: 'PASSWORD_NOT_REGISTERED',
			});
			expect(data.setupStatus).toBe('IN_PROGRESS');
			expect(logsOf(SETUP_EVENTS.completeFailed)).toHaveLength(1);
			expect(logsOf(SETUP_EVENTS.completed)).toHaveLength(0);
		});

		it('COMPLETED を保存できない場合は完了にせず、失敗を記録する', async () => {
			const { service, ports, data, logsOf } = setup();
			await service.open();
			await advanceTo(service, 'LOG_CHECK');
			ports.saveSetupStatus.mockRejectedValueOnce(new Error('write failed'));
			expect(await service.completeStep('LOG_CHECK')).toMatchObject({
				ok: false,
				reason: 'CHECK_FAILED',
				errorCode: 'STORAGE_WRITE_FAILED',
			});
			expect(data.setupStatus).toBe('IN_PROGRESS');
			expect(logsOf(SETUP_EVENTS.completeFailed)[0]).toMatchObject({ level: 'ERROR' });
		});
	});

	describe('中断・再開', () => {
		it('中断すると進み具合を保存して記録し、新しい画面で続きから再開できる', async () => {
			const first = setup();
			await first.service.open();
			await advanceTo(first.service, 'AUTH_METHOD');
			expect(await first.service.interrupt()).toMatchObject({
				status: 'interrupted',
				currentStep: 'AUTH_METHOD',
			});
			expect(first.data.progress).toMatchObject({
				completedSteps: ['OVERVIEW', 'UNSUPPORTED_PATHS', 'ACCOUNT'],
				interrupted: true,
			});
			expect(first.logsOf(SETUP_EVENTS.interrupted)[0]).toMatchObject({
				result: 'INTERRUPTED',
				context: { step: 'AUTH_METHOD', completedCount: 3 },
			});
			// 中断中は工程を進めない
			expect(await first.service.completeStep('AUTH_METHOD')).toMatchObject({
				reason: 'NOT_CURRENT_STEP',
			});

			const reopened = first.create();
			expect(await reopened.open()).toEqual({
				status: 'in_progress',
				currentStep: 'AUTH_METHOD',
				completedSteps: ['OVERVIEW', 'UNSUPPORTED_PATHS', 'ACCOUNT'],
				resumed: true,
			});
			expect(first.data.progress?.interrupted).toBe(false);
			expect(first.logsOf(SETUP_EVENTS.resumed)[0]).toMatchObject({
				result: 'STARTED',
				context: { step: 'AUTH_METHOD', completedCount: 3, previouslyInterrupted: true },
			});
			expect((await reopened.completeStep('AUTH_METHOD')).ok).toBe(true);
		});

		it('中断を保存できない場合は記録して reject し、実行中のままにする', async () => {
			const { service, ports, logsOf } = setup();
			await service.open();
			ports.progress.save.mockRejectedValueOnce(new Error('write failed'));
			await expect(service.interrupt()).rejects.toThrow('write failed');
			expect(logsOf(SETUP_EVENTS.interruptFailed)).toHaveLength(1);
			expect((await service.completeStep('OVERVIEW')).ok).toBe(true);
		});

		it('保存された完了済み工程は先頭から順に並んでいる部分だけを採用する（工程を飛ばさない）', async () => {
			const { service } = setup({
				setupStatus: 'IN_PROGRESS',
				progress: {
					completedSteps: ['OVERVIEW', 'ACCOUNT', 'AUTH_METHOD'],
					interrupted: false,
					updatedAt: '2026-01-01T00:00:00.000Z',
				},
			});
			expect(await service.open()).toMatchObject({
				currentStep: 'UNSUPPORTED_PATHS',
				completedSteps: ['OVERVIEW'],
			});
		});

		it('全工程が完了済みで未完了の場合（完了の保存に失敗した場合）は最後の工程からやり直す', async () => {
			const { service } = setup({
				setupStatus: 'IN_PROGRESS',
				progress: {
					completedSteps: [...SETUP_STEPS],
					interrupted: false,
					updatedAt: '2026-01-01T00:00:00.000Z',
				},
			});
			expect(await service.open()).toMatchObject({ currentStep: 'LOG_CHECK' });
		});

		it('進み具合を読み込めない場合は記録して最初の工程からやり直す', async () => {
			const { service, ports, logsOf } = setup({ setupStatus: 'IN_PROGRESS' });
			ports.progress.load.mockRejectedValueOnce(new Error('invalid progress'));
			expect(await service.open()).toMatchObject({ currentStep: 'OVERVIEW', resumed: true });
			expect(logsOf(SETUP_EVENTS.progressUnreadable)[0]).toMatchObject({
				level: 'WARN',
				errorCode: 'STORAGE_READ_FAILED',
			});
		});
	});

	it('識別済みのアカウントだけを返す', async () => {
		const { service, data } = setup();
		data.accounts = [
			...data.accounts,
			{ ...data.accounts[0]!, id: 'account-2', identificationStatus: 'unresolved' },
		];
		expect((await service.listIdentifiedAccounts()).map((account) => account.id)).toEqual([
			'account-1',
		]);
	});
});
