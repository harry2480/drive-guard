import { createAuthFailureTracker } from '@/src/auth/auth-failure-tracker';
import { createPasswordAuthenticator } from '@/src/auth/password-authenticator';
import { createPasswordReplacer } from '@/src/auth/password-replacement';
import { createRateLimitedPasswordVerifier } from '@/src/auth/rate-limited-password-verifier';
import { createRecoveryCodeManager } from '@/src/auth/recovery-code-manager';
import { createAuthorizationManager } from '@/src/authorization/authorization-manager';
import type { LogSink } from '@/src/logging/log-sink';
import { createLogger } from '@/src/logging/logger';
import {
	type AuthSettingsService,
	createAuthSettingsService,
} from '@/src/operations/auth-settings-service';
import { createSettingsChangeGate } from '@/src/operations/settings-change-gate';
import { createDataDatabase } from '@/src/storage/data-database';
import { createDataStore } from '@/src/storage/data-store';
import { createStorageLog } from '@/src/storage/storage-log';

export type AuthSettingsRuntimeOptions = {
	/** ログの保存先。拡張機能ページでは Service Worker と同じ IndexedDB のログに書き込む */
	readonly sink: LogSink;
	readonly extensionVersion: string;
};

/**
 * 拡張機能ページ（設定画面）で使う AuthSettingsService を本番の依存関係で組み立てる。
 * パスワード・リカバリーコードは拡張機能ページの中だけで扱い、Content Script には渡さない。
 * 認証許可はこのページで発行し、同じ操作の中で設定変更ゲートが消費する（30 秒で失効する使い捨て）。
 */
export const createAuthSettingsRuntime = ({
	sink,
	extensionVersion,
}: AuthSettingsRuntimeOptions): AuthSettingsService => {
	const now = () => Date.now();
	const generateId = () => crypto.randomUUID();
	const createModuleLogger = (module: string) =>
		createLogger({ module, sink, extensionVersion, now, generateId });
	const logger = createModuleLogger('auth');
	const dataStore = createDataStore({
		db: createDataDatabase(),
		storageLog: createStorageLog(createModuleLogger('storage')),
	});
	const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
	const authenticator = createPasswordAuthenticator({
		dataStore,
		logger,
		now,
		generateId,
		randomBytes,
	});
	const authorizationManager = createAuthorizationManager({
		logger: createModuleLogger('authorization'),
		now,
		generateId,
	});
	return createAuthSettingsService({
		dataStore,
		authenticator,
		verifier: createRateLimitedPasswordVerifier({
			authenticator,
			tracker: createAuthFailureTracker({ dataStore, logger, now }),
		}),
		replacer: createPasswordReplacer({ dataStore, logger, now, generateId, randomBytes }),
		recoveryCodes: createRecoveryCodeManager({
			dataStore,
			logger,
			getRandomValues: (array) => crypto.getRandomValues(array),
			generateId,
			now,
		}),
		authorizationManager,
		gate: createSettingsChangeGate({
			authorizationManager,
			logger: createModuleLogger('operations'),
		}),
		logger,
		generateId,
		documentId: generateId(),
	});
};
