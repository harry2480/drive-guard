import { AppError } from '@/src/errors/app-error';
import type { AuthCancelReason } from '@/src/schemas/auth-request';

/**
 * 追加認証画面（UI-007）と認証要求を管理する側（Service Worker）との境界。
 *
 * 画面はこのインターフェースだけを通してデータ取得・認証・キャンセルを行う。
 * 戻り値は外部入力として扱い、画面側で AuthRequestViewSchema・AuthSubmitResultSchema で検証する。
 * パスワードは拡張機能ページから Service Worker へだけ渡し、Content Script には渡さない。
 */
export type AuthRequestGateway = {
	/** 表示する認証要求を取得する。取得できない場合は reject する */
	load(): Promise<unknown>;
	/** 削除専用パスワードで認証する。認証許可の発行は受け取った側が行う */
	submitPassword(password: string): Promise<unknown>;
	/** 認証要求をキャンセルする。対象の操作は拒否される */
	cancel(reason: AuthCancelReason): Promise<void>;
};

/**
 * Service Worker の操作処理フロー（#48）と接続するまでの実装。
 * どの呼び出しも失敗させ、認証要求を表示・認証できないようにする（Fail Closed）。
 */
export function createUnavailableAuthRequestGateway(): AuthRequestGateway {
	const unavailable = () =>
		Promise.reject(
			new AppError('AUTH_VERIFICATION_FAILED', '認証要求の取得元が接続されていません'),
		);
	return { load: unavailable, submitPassword: unavailable, cancel: unavailable };
}
