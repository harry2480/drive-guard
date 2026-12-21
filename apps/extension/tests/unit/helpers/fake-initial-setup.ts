import { vi } from 'vitest';
import type { LogSink } from '@/src/logging/log-sink';
import { InMemoryLogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import type { AuthSettingsStatus } from '@/src/operations/auth-settings-service';
import type { InitialSetupPorts } from '@/src/operations/initial-setup-service';
import type { GoogleAccount } from '@/src/schemas/google-account';
import type { ExtensionState, SetupStatus } from '@/src/schemas/local-settings';
import type { ProtectedResource } from '@/src/schemas/protected-resource';
import type { SetupProgress } from '@/src/storage/setup-progress-store';
import { protectedResource } from './storage-test-setup';

/** テスト用の固定値。実在のアカウント情報は含めない */
export const TEST_ACCOUNT: GoogleAccount = {
	id: 'account-1',
	email: 'user@example.com',
	displayName: 'テスト利用者',
	firstSeenAt: '2026-01-01T00:00:00.000Z',
	lastVerifiedAt: '2026-01-01T00:00:00.000Z',
	identificationStatus: 'identified',
};

/** 初期セットアップのデータ（ストレージ・認証設定・保護対象・ログ）をメモリ上で表すフェイク */
export type FakeSetupData = {
	setupStatus: SetupStatus;
	progress: SetupProgress | null;
	accounts: GoogleAccount[];
	auth: AuthSettingsStatus;
	resources: ProtectedResource[];
	extensionState: ExtensionState;
};

export const createFakeSetupData = (overrides: Partial<FakeSetupData> = {}): FakeSetupData => ({
	setupStatus: 'NOT_STARTED',
	progress: null,
	accounts: [TEST_ACCOUNT],
	auth: { passwordRegistered: true, remainingRecoveryCodes: 10 },
	resources: [protectedResource()],
	extensionState: 'SETUP_REQUIRED',
	...overrides,
});

/** ログの記録を失敗させられる LogSink */
class SwitchableLogSink implements LogSink {
	readonly memory = new InMemoryLogSink();
	failing = false;

	write(entry: Parameters<LogSink['write']>[0]): Promise<void> {
		if (this.failing) return Promise.reject(new Error('log storage unavailable'));
		return this.memory.write(entry);
	}

	get entries() {
		return this.memory.entries;
	}
}

let idCount = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++idCount).padStart(12, '0')}`;

/** フェイクのデータを読み書きする InitialSetupPorts と、記録先の Logger を作る */
export const createFakeSetupPorts = (data: FakeSetupData) => {
	const sink = new SwitchableLogSink();
	const logger = createLogger({
		module: 'setup',
		sink,
		extensionVersion: '0.0.0',
		now: () => Date.parse('2026-01-01T00:00:00.000Z'),
		generateId: uuid,
	});
	const ports = {
		loadSetupStatus: vi.fn(() => Promise.resolve(data.setupStatus)),
		saveSetupStatus: vi.fn((status: SetupStatus) => {
			data.setupStatus = status;
			return Promise.resolve();
		}),
		progress: {
			load: vi.fn(() => Promise.resolve(data.progress)),
			save: vi.fn((progress: SetupProgress) => {
				data.progress = progress;
				return Promise.resolve();
			}),
		},
		listAccounts: vi.fn(() => Promise.resolve(data.accounts)),
		getAuthStatus: vi.fn(() => Promise.resolve(data.auth)),
		listProtectedResources: vi.fn(() => Promise.resolve(data.resources)),
		loadExtensionState: vi.fn(() => Promise.resolve(data.extensionState)),
		findLogEvents: vi.fn((traceId: string) =>
			Promise.resolve(
				sink.entries.filter((entry) => entry.traceId === traceId).map((entry) => entry.event),
			),
		),
	} satisfies InitialSetupPorts;
	return { ports, logger, sink };
};
