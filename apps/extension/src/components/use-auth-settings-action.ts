import type { AuthSettingsFeedbackState } from '@/src/components/auth-settings-feedback';
import { normalizeError } from '@/src/errors/normalize-error';
import type { Logger } from '@/src/logging/logger';
import { useCallback, useState } from 'react';

/**
 * 認証設定・リカバリー画面の操作を実行し、実行中の状態と結果の表示を管理する。
 * 想定外の失敗（reject）はエラーコード付きで表示し、共通 Logger に記録する。
 * 入力値（パスワード・リカバリーコード）はログに含めない。
 */
export function useAuthSettingsAction(logger: Pick<Logger, 'log'>) {
	const [pending, setPending] = useState(false);
	const [feedback, setFeedback] = useState<AuthSettingsFeedbackState | null>(null);

	const run = useCallback(
		async <T>(event: string, action: () => Promise<T>): Promise<T | undefined> => {
			setPending(true);
			setFeedback(null);
			try {
				return await action();
			} catch (error) {
				const { code } = normalizeError(error, { fallbackCode: 'STORAGE_WRITE_FAILED' });
				setFeedback({ kind: 'unexpected', code });
				logger
					.log({
						level: 'ERROR',
						category: 'AUTH',
						event,
						message: '認証設定の操作を完了できませんでした',
						result: 'FAILURE',
						error,
						errorCode: code,
					})
					.catch((logError: unknown) => {
						// ログの保存先自体が使えない場合があるため、記録の失敗はコンソールに残す
						console.error('[LOG_PERSIST_FAILED] 認証設定の操作の失敗を記録できませんでした', {
							code,
							logError,
						});
					});
				return undefined;
			} finally {
				setPending(false);
			}
		},
		[logger],
	);

	return { pending, feedback, setFeedback, run };
}
