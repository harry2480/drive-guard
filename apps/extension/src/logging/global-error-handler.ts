import type { Logger } from '@/src/logging/logger';

/**
 * 未処理例外・未処理 Promise Rejection の捕捉（要件 FR-032、AC-046）。
 *
 * Service Worker・Content Script・拡張機能ページのグローバルオブジェクト（`self`・`window`）を
 * 引数で受け取り、`error`・`unhandledrejection` イベントを捕捉して報告する。
 * ブラウザ既定のエラー表示は妨げない（preventDefault しない）。
 *
 * 報告処理自体の失敗は onReportFailure に渡す。報告処理の失敗を再び未処理 Rejection にすると
 * 捕捉と報告が無限に繰り返されるため、ここでは reject させない。
 */

/** 未処理エラーの種類 */
export const UNHANDLED_ERROR_KINDS = ['EXCEPTION', 'REJECTION'] as const;
export type UnhandledErrorKind = (typeof UNHANDLED_ERROR_KINDS)[number];

/** 捕捉した未処理エラーを報告する。ログに記録できなかった場合は reject する */
export type UnhandledErrorReporter = (kind: UnhandledErrorKind, error: unknown) => Promise<void>;

type GlobalEventListener = (event: unknown) => void;

/** `self`・`window` のうち、イベントの購読に使う部分 */
export type GlobalErrorEventTarget = {
	addEventListener(type: 'error' | 'unhandledrejection', listener: GlobalEventListener): void;
	removeEventListener(type: 'error' | 'unhandledrejection', listener: GlobalEventListener): void;
};

/** 1つの実行コンテキストで報告する件数の上限。エラーが繰り返し発生してもログを埋め尽くさない */
export const DEFAULT_MAX_UNHANDLED_ERROR_REPORTS = 50;

export type GlobalErrorHandlerOptions = {
	readonly target: GlobalErrorEventTarget;
	readonly report: UnhandledErrorReporter;
	/** 報告処理が失敗した場合に呼ぶ。本番では console.error に出力する */
	readonly onReportFailure: (error: unknown, original: unknown) => void;
	readonly maxReports?: number;
	/**
	 * 報告対象にするかを判定する。省略時はすべて報告する。
	 * Content Script ではページ側のスクリプトのエラーイベントも届くため、拡張機能のエラーだけに絞り込む。
	 */
	readonly shouldReport?: (kind: UnhandledErrorKind, event: unknown) => boolean;
};

const readProperty = (value: unknown, key: string): unknown =>
	typeof value === 'object' && value !== null && key in value
		? (value as Record<string, unknown>)[key]
		: undefined;

/**
 * イベントから捕捉対象の値を取り出す。
 * ErrorEvent は error（取得できない場合は message）、PromiseRejectionEvent は reason を使う。
 */
export const extractUnhandledError = (kind: UnhandledErrorKind, event: unknown): unknown => {
	if (kind === 'REJECTION') {
		return readProperty(event, 'reason');
	}
	const error = readProperty(event, 'error');
	if (error !== undefined && error !== null) {
		return error;
	}
	// スクリプトの読み込み失敗など、error を持たない ErrorEvent はメッセージだけを使う
	const message = readProperty(event, 'message');
	return typeof message === 'string' && message !== '' ? message : 'Unknown error event';
};

/**
 * 指定したスクリプトの URL 接頭辞（拡張機能のオリジン）で発生した例外だけを報告対象にする。
 * Promise Rejection は発生した実行環境（ワールド）にのみ通知されるため、そのまま報告対象にする。
 */
export const createScriptOriginFilter =
	(scriptUrlPrefix: string) =>
	(kind: UnhandledErrorKind, event: unknown): boolean => {
		if (kind === 'REJECTION') {
			return true;
		}
		const filename = readProperty(event, 'filename');
		return typeof filename === 'string' && filename.startsWith(scriptUrlPrefix);
	};

/** グローバルな捕捉を開始する。戻り値の関数で捕捉を停止する */
export const installGlobalErrorHandlers = (options: GlobalErrorHandlerOptions): (() => void) => {
	const {
		target,
		report,
		onReportFailure,
		maxReports = DEFAULT_MAX_UNHANDLED_ERROR_REPORTS,
		shouldReport = () => true,
	} = options;
	let reported = 0;

	const handle = (kind: UnhandledErrorKind, event: unknown) => {
		if (reported >= maxReports || !shouldReport(kind, event)) {
			return;
		}
		reported += 1;
		const error = extractUnhandledError(kind, event);
		report(kind, error).catch((reportError: unknown) => {
			onReportFailure(reportError, error);
		});
	};

	const onError: GlobalEventListener = (event) => handle('EXCEPTION', event);
	const onRejection: GlobalEventListener = (event) => handle('REJECTION', event);
	target.addEventListener('error', onError);
	target.addEventListener('unhandledrejection', onRejection);
	return () => {
		target.removeEventListener('error', onError);
		target.removeEventListener('unhandledrejection', onRejection);
	};
};

/** 未処理エラーのログイベント名 */
export const UNHANDLED_ERROR_EVENTS = {
	EXCEPTION: 'error.unhandled_exception',
	REJECTION: 'error.unhandled_rejection',
} as const satisfies Record<UnhandledErrorKind, string>;

/** 実行コンテキスト。ログの context に記録する */
export type ExecutionContext = 'service-worker' | 'content-script' | 'extension-page';

/**
 * 共通 Logger に記録する UnhandledErrorReporter を作る。
 * エラーコードを特定できない場合は UNHANDLED_EXCEPTION とする。
 */
export const createLoggerErrorReporter =
	(logger: Logger, executionContext: ExecutionContext): UnhandledErrorReporter =>
	async (kind, error) => {
		await logger.log({
			level: 'ERROR',
			category: 'ERROR',
			event: UNHANDLED_ERROR_EVENTS[kind],
			message:
				kind === 'EXCEPTION'
					? '未処理の例外を捕捉しました'
					: '未処理の Promise Rejection を捕捉しました',
			result: 'FAILURE',
			error,
			errorCode: 'UNHANDLED_EXCEPTION',
			context: { executionContext, kind },
		});
	};

/** 未処理エラーをログに記録できなかった場合の出力先。Logger が使えないため開発者コンソールに出す */
export const reportUnloggedError = (error: unknown, original: unknown): void => {
	console.error('[LOG_PERSIST_FAILED] 未処理エラーをログに記録できませんでした', error, original);
};

/** 共通 Logger に記録するグローバルな捕捉を開始する。Service Worker・拡張機能ページで使う */
export const installLoggerErrorCapture = (options: {
	readonly target: GlobalErrorEventTarget;
	readonly logger: Logger;
	readonly executionContext: ExecutionContext;
}): (() => void) =>
	installGlobalErrorHandlers({
		target: options.target,
		report: createLoggerErrorReporter(options.logger, options.executionContext),
		onReportFailure: reportUnloggedError,
	});
