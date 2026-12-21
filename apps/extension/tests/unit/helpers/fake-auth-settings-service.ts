import type { AuthSettingsService } from '@/src/operations/auth-settings-service';
import { vi } from 'vitest';

/** テスト用のダミーのリカバリーコード。実際に発行されたコードではない */
export const DUMMY_CODES = Array.from(
	{ length: 10 },
	(_, index) => `TEST0-CODE0-${String(index).padStart(5, '0')}`,
);

const issuedCodes = (invalidatedCount = 0) => ({
	codes: DUMMY_CODES,
	issuedAt: '2026-01-01T00:00:00.000Z',
	invalidatedCount,
});

/** 各メソッドを vi.fn で差し替えた AuthSettingsService。既定ではすべて成功する */
export const createFakeAuthSettingsService = () => ({
	getStatus: vi.fn<AuthSettingsService['getStatus']>(() =>
		Promise.resolve({ passwordRegistered: true, remainingRecoveryCodes: 10 }),
	),
	registerPassword: vi.fn<AuthSettingsService['registerPassword']>(() =>
		Promise.resolve({ ok: true, recoveryCodes: issuedCodes() }),
	),
	changePassword: vi.fn<AuthSettingsService['changePassword']>(() => Promise.resolve({ ok: true })),
	reissueRecoveryCodes: vi.fn<AuthSettingsService['reissueRecoveryCodes']>(() =>
		Promise.resolve({ ok: true, recoveryCodes: issuedCodes(10) }),
	),
	reenrollWithRecoveryCode: vi.fn<AuthSettingsService['reenrollWithRecoveryCode']>(() =>
		Promise.resolve({ ok: true, remainingRecoveryCodes: 9 }),
	),
});

export const createFakeUiLogger = () => ({
	log: vi.fn(() => Promise.resolve({} as never)),
});
