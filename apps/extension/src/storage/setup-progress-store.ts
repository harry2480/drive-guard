import { z } from 'zod';
import { AppError } from '@/src/errors/app-error';
import { TimestampSchema } from '@/src/schemas/common';
import type { KeyValueStorage } from '@/src/storage/key-value-storage';

/**
 * 初期セットアップ（UI-001、要件 FR-001）の工程の進み具合を chrome.storage.local に保存する。
 *
 * 進行状態（NOT_STARTED・IN_PROGRESS・COMPLETED）は設定ストア（settings-store.ts）の `setupStatus` を正とし、
 * ここでは中断・再開のために「どの工程まで終えたか」だけを持つ。拡張機能の状態（ACTIVE かどうか）の
 * 判定には使わない。既存の設定データ（LocalSettings）とは別のキーに保存し、設定のスキーマ移行の対象にしない。
 */

/** 初期セットアップの工程（要件 FR-001 の 1〜8）。この順に実行する */
export const SETUP_STEPS = [
	/** 1. 製品概要および保護範囲の説明 */
	'OVERVIEW',
	/** 2. 非対応経路および制約の説明 */
	'UNSUPPORTED_PATHS',
	/** 3. 操作する Google アカウントの識別確認 */
	'ACCOUNT',
	/** 4. 認証方式の登録 */
	'AUTH_METHOD',
	/** 5. リカバリーコードの発行 */
	'RECOVERY_CODES',
	/** 6. 初期保護対象の登録 */
	'PROTECTED_RESOURCES',
	/** 7. 保護機能の動作確認 */
	'PROTECTION_CHECK',
	/** 8. ログ保存機能の動作確認 */
	'LOG_CHECK',
] as const;
const SetupStepSchema = z.enum(SETUP_STEPS);
export type SetupStep = z.infer<typeof SetupStepSchema>;

/** chrome.storage.local のキー */
export const SETUP_PROGRESS_KEY = 'setupProgress';

const SetupProgressSchema = z.strictObject({
	/** 完了した工程。先頭から順に並ぶ */
	completedSteps: z.array(SetupStepSchema).max(SETUP_STEPS.length),
	/** 利用者が中断した状態で終わっているか */
	interrupted: z.boolean(),
	updatedAt: TimestampSchema,
});
export type SetupProgress = z.infer<typeof SetupProgressSchema>;

export type SetupProgressStore = {
	/** 保存されている進み具合を返す。未保存なら null。値が不正な場合は STORAGE_READ_FAILED で reject する */
	load(): Promise<SetupProgress | null>;
	save(progress: SetupProgress): Promise<void>;
};

export const createSetupProgressStore = (storage: KeyValueStorage): SetupProgressStore => ({
	load: async () => {
		const raw = (await storage.get([SETUP_PROGRESS_KEY]))[SETUP_PROGRESS_KEY];
		if (raw === undefined) return null;
		const parsed = SetupProgressSchema.safeParse(raw);
		if (!parsed.success) {
			throw new AppError('STORAGE_READ_FAILED', `Invalid ${SETUP_PROGRESS_KEY}`);
		}
		return parsed.data;
	},
	save: async (progress) => {
		const parsed = SetupProgressSchema.safeParse(progress);
		if (!parsed.success) {
			throw new AppError('STORAGE_WRITE_FAILED', `Invalid ${SETUP_PROGRESS_KEY}`);
		}
		await storage.set({ [SETUP_PROGRESS_KEY]: parsed.data });
	},
});
