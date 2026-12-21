import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthFailureTracker } from '@/src/auth/auth-failure-tracker';
import { createPasswordAuthenticator } from '@/src/auth/password-authenticator';
import { createPasswordReplacer } from '@/src/auth/password-replacement';
import { createRateLimitedPasswordVerifier } from '@/src/auth/rate-limited-password-verifier';
import { createRecoveryCodeManager } from '@/src/auth/recovery-code-manager';
import {
	type AuthorizationManager,
	createAuthorizationManager,
} from '@/src/authorization/authorization-manager';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import { createAuthSettingsService } from '@/src/operations/auth-settings-service';
import {
	createSettingsChangeGate,
	SETTINGS_CHANGE_EVENT,
} from '@/src/operations/settings-change-gate';
import { createDataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';
import { createTestDatabase, uuid } from '../helpers/storage-test-setup';

/** テスト用のダミー値。実在のパスワードではない */
const PASSWORD = 'dummy-first-passphrase';
const NEW_PASSWORD = 'dummy-second-passphrase';
const WRONG_PASSWORD = 'dummy-wrong-passphrase';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

const opened: { close(): void }[] = [];

afterEach(() => {
	for (const db of opened.splice(0)) db.close();
});

const setup = (
	options: { authorizationManager?: (real: AuthorizationManager) => AuthorizationManager } = {},
) => {
	const db = createTestDatabase();
	opened.push(db);
	let idCount = 0;
	const generateId = () => uuid(++idCount);
	const now = () => T0;
	const sink = new InMemoryLogSink();
	const logger = createLogger({ module: 'auth', sink, extensionVersion: '0.0.0', now, generateId });
	const dataStore = createDataStore({ db, storageLog: createStorageLog(logger) });
	let seed = 0;
	const randomBytes = (length: number) => {
		seed += 1;
		return Uint8Array.from({ length }, (_, index) => (seed * 17 + index) & 0xff);
	};
	const authenticator = createPasswordAuthenticator({
		dataStore,
		logger,
		now,
		generateId,
		randomBytes,
	});
	const verify = vi.spyOn(authenticator, 'verify');
	const realAuthorization = createAuthorizationManager({ logger, now, generateId });
	const authorizationManager =
		options.authorizationManager?.(realAuthorization) ?? realAuthorization;
	const recoveryCodes = createRecoveryCodeManager({
		dataStore,
		logger,
		getRandomValues: (array) => crypto.getRandomValues(array),
		generateId,
		now,
	});
	const service = createAuthSettingsService({
		dataStore,
		authenticator,
		verifier: createRateLimitedPasswordVerifier({
			authenticator,
			tracker: createAuthFailureTracker({ dataStore, logger, now }),
		}),
		replacer: createPasswordReplacer({ dataStore, logger, now, generateId, randomBytes }),
		recoveryCodes,
		authorizationManager,
		gate: createSettingsChangeGate({ authorizationManager, logger }),
		logger,
		generateId,
		documentId: 'options-document',
	});
	return {
		service,
		authenticator,
		recoveryCodes,
		verify,
		sink,
		gateEntries: () => sink.entries.filter((entry) => entry.event === SETTINGS_CHANGE_EVENT),
	};
};

/** パスワードを登録し、初期のリカバリーコードを返す */
const registerInitial = async (service: ReturnType<typeof setup>['service']) => {
	const result = await service.registerPassword({ newPassword: PASSWORD });
	if (!result.ok) throw new Error('登録できない');
	return result.recoveryCodes.codes;
};

describe('createAuthSettingsService', () => {
	describe('registerPassword', () => {
		it('初回はパスワードを登録し、初期のリカバリーコードを10個発行する', async () => {
			const { service } = setup();
			expect(await service.getStatus()).toEqual({
				passwordRegistered: false,
				remainingRecoveryCodes: 0,
			});

			const codes = await registerInitial(service);

			expect(codes).toHaveLength(10);
			expect(await service.getStatus()).toEqual({
				passwordRegistered: true,
				remainingRecoveryCodes: 10,
			});
		});

		it('登録済みの場合は上書きせず、リカバリーコードも発行しない', async () => {
			const { service, authenticator } = setup();
			await registerInitial(service);

			expect(await service.registerPassword({ newPassword: NEW_PASSWORD })).toEqual({
				ok: false,
				kind: 'already_registered',
			});
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ status: 'SUCCESS' });
		});

		it('条件を満たさないパスワードは登録しない', async () => {
			const { service } = setup();
			expect(await service.registerPassword({ newPassword: 'short' })).toEqual({
				ok: false,
				kind: 'invalid_password',
				reason: 'TOO_SHORT',
			});
			expect(await service.getStatus()).toMatchObject({ passwordRegistered: false });
		});
	});

	describe('changePassword（AC-035）', () => {
		it('現在のパスワードで追加認証し、CHANGE_AUTH の認証許可を消費してから変更する', async () => {
			const { service, authenticator, gateEntries, sink } = setup();
			await registerInitial(service);

			const result = await service.changePassword({
				currentPassword: PASSWORD,
				newPassword: NEW_PASSWORD,
			});

			expect(result).toEqual({ ok: true });
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ reason: 'MISMATCH' });
			expect(await authenticator.verify(NEW_PASSWORD)).toMatchObject({ status: 'SUCCESS' });
			expect(gateEntries().at(-1)).toMatchObject({
				result: 'SUCCESS',
				context: { changeKind: 'CHANGE_AUTH_METHOD', operationType: 'CHANGE_AUTH' },
			});
			expect(sink.entries.find((entry) => entry.event === 'grant.consumed')).toMatchObject({
				operation: 'CHANGE_AUTH',
				accountId: 'extension-settings',
				resourceIds: ['settings:CHANGE_AUTH_METHOD'],
			});
		});

		it('現在のパスワードが一致しない場合は変更しない', async () => {
			const { service, authenticator, gateEntries } = setup();
			await registerInitial(service);

			expect(
				await service.changePassword({
					currentPassword: WRONG_PASSWORD,
					newPassword: NEW_PASSWORD,
				}),
			).toEqual({ ok: false, kind: 'auth_failed', errorCode: 'AUTH_FAILED' });
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ status: 'SUCCESS' });
			expect(gateEntries()).toHaveLength(0);
		});

		it('新しいパスワードが条件を満たさない場合は、認証の前に止める', async () => {
			const { service, verify } = setup();
			await registerInitial(service);
			verify.mockClear();

			expect(
				await service.changePassword({ currentPassword: PASSWORD, newPassword: 'short' }),
			).toEqual({ ok: false, kind: 'invalid_password', reason: 'TOO_SHORT' });
			expect(verify).not.toHaveBeenCalled();
		});

		it('パスワードが未登録の場合は変更できない', async () => {
			const { service } = setup();
			expect(
				await service.changePassword({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
			).toEqual({ ok: false, kind: 'not_registered' });
		});

		it('連続で失敗すると待機中は照合せずに拒否する（FR-016）', async () => {
			const { service, verify } = setup();
			await registerInitial(service);
			for (let i = 0; i < 5; i += 1) {
				await service.changePassword({
					currentPassword: WRONG_PASSWORD,
					newPassword: NEW_PASSWORD,
				});
			}
			verify.mockClear();

			expect(
				await service.changePassword({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
			).toMatchObject({ ok: false, kind: 'rate_limited', errorCode: 'AUTH_RATE_LIMITED' });
			expect(verify).not.toHaveBeenCalled();
		}, 30_000); // Argon2id の計算を7回行うため、カバレッジ計測下では既定の5秒を超えることがある

		it('認証許可を発行できない場合は変更しない（Fail Closed）', async () => {
			const { service, authenticator } = setup({
				authorizationManager: (real) => ({
					...real,
					issue: () => Promise.resolve({ ok: false, errorCode: 'LOG_PERSIST_FAILED' }),
				}),
			});
			await registerInitial(service);

			expect(
				await service.changePassword({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
			).toEqual({ ok: false, kind: 'rejected', errorCode: 'LOG_PERSIST_FAILED' });
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ status: 'SUCCESS' });
		});

		it('認証許可を消費できない場合は変更しない（Fail Closed）', async () => {
			const { service, authenticator } = setup({
				authorizationManager: (real) => ({
					...real,
					consume: () => Promise.resolve({ ok: false, errorCode: 'GRANT_EXPIRED' }),
				}),
			});
			await registerInitial(service);

			expect(
				await service.changePassword({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
			).toEqual({ ok: false, kind: 'rejected', errorCode: 'GRANT_EXPIRED' });
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ status: 'SUCCESS' });
		});
	});

	describe('reissueRecoveryCodes', () => {
		it('追加認証に成功した場合だけ再発行し、古い未使用コードを無効化する', async () => {
			const { service, gateEntries } = setup();
			const oldCodes = await registerInitial(service);

			const result = await service.reissueRecoveryCodes({ currentPassword: PASSWORD });

			if (!result.ok) throw new Error('再発行できない');
			expect(result.recoveryCodes.codes).toHaveLength(10);
			expect(result.recoveryCodes.invalidatedCount).toBe(10);
			expect(gateEntries().at(-1)).toMatchObject({
				result: 'SUCCESS',
				context: { changeKind: 'REISSUE_RECOVERY_CODES', operationType: 'CHANGE_AUTH' },
			});
			expect(
				await service.reenrollWithRecoveryCode({
					recoveryCode: oldCodes[0] ?? '',
					newPassword: NEW_PASSWORD,
				}),
			).toEqual({ ok: false, kind: 'rejected', errorCode: 'RECOVERY_CODE_INVALID' });
		});

		it('追加認証に失敗した場合は再発行せず、既存のコードを残す', async () => {
			const { service } = setup();
			await registerInitial(service);
			const remainingBefore = (await service.getStatus()).remainingRecoveryCodes;

			expect(await service.reissueRecoveryCodes({ currentPassword: WRONG_PASSWORD })).toEqual({
				ok: false,
				kind: 'auth_failed',
				errorCode: 'AUTH_FAILED',
			});
			expect((await service.getStatus()).remainingRecoveryCodes).toBe(remainingBefore);
		});
	});

	describe('reenrollWithRecoveryCode', () => {
		it('リカバリーコードで新しいパスワードを再登録できる（AC-032）', async () => {
			const { service, authenticator } = setup();
			const codes = await registerInitial(service);

			expect(
				await service.reenrollWithRecoveryCode({
					recoveryCode: codes[0] ?? '',
					newPassword: NEW_PASSWORD,
				}),
			).toEqual({ ok: true, remainingRecoveryCodes: 9 });
			expect(await authenticator.verify(NEW_PASSWORD)).toMatchObject({ status: 'SUCCESS' });
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ reason: 'MISMATCH' });
		});

		it('使用済みのリカバリーコードは再利用できない（AC-033）', async () => {
			const { service } = setup();
			const codes = await registerInitial(service);
			const code = codes[0] ?? '';
			await service.reenrollWithRecoveryCode({ recoveryCode: code, newPassword: NEW_PASSWORD });

			expect(
				await service.reenrollWithRecoveryCode({ recoveryCode: code, newPassword: PASSWORD }),
			).toEqual({ ok: false, kind: 'rejected', errorCode: 'RECOVERY_CODE_CONSUMED' });
		});

		it('一致しないコードは拒否し、パスワードを変更しない', async () => {
			const { service, authenticator } = setup();
			await registerInitial(service);

			expect(
				await service.reenrollWithRecoveryCode({
					recoveryCode: 'not-a-code',
					newPassword: NEW_PASSWORD,
				}),
			).toEqual({ ok: false, kind: 'rejected', errorCode: 'RECOVERY_CODE_INVALID' });
			expect(await authenticator.verify(PASSWORD)).toMatchObject({ status: 'SUCCESS' });
		});

		it('新しいパスワードが条件を満たさない場合は、コードを消費しない', async () => {
			const { service } = setup();
			const codes = await registerInitial(service);

			expect(
				await service.reenrollWithRecoveryCode({ recoveryCode: codes[0] ?? '', newPassword: 'x' }),
			).toEqual({ ok: false, kind: 'invalid_password', reason: 'TOO_SHORT' });
			expect((await service.getStatus()).remainingRecoveryCodes).toBe(10);
		});

		it('ストレージ障害は reject する', async () => {
			const { service, recoveryCodes } = setup();
			const codes = await registerInitial(service);
			vi.spyOn(recoveryCodes, 'redeem').mockRejectedValue(new Error('IndexedDB unavailable'));

			await expect(
				service.reenrollWithRecoveryCode({
					recoveryCode: codes[0] ?? '',
					newPassword: NEW_PASSWORD,
				}),
			).rejects.toThrow('IndexedDB unavailable');
		});
	});
});
