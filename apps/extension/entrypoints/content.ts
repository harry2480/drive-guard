import { startSelectionReader } from '@/src/adapters/google-drive/drive-selection-reader';
import { startDriveAdapter } from '@/src/adapters/google-drive/start-drive-adapter';
import { CONTENT_SCRIPT_MATCHES } from '@/src/config/manifest-permissions';
import { ConsoleLogSink } from '@/src/logging/console-log-sink';
import {
	createScriptOriginFilter,
	installGlobalErrorHandlers,
	reportUnloggedError,
} from '@/src/logging/global-error-handler';
import { createLogger } from '@/src/logging/logger';
import { createErrorReportSender } from '@/src/messaging/error-report';
import { createRuntimeTransport } from '@/src/messaging/runtime-messaging';

export default defineContentScript({
	matches: [...CONTENT_SCRIPT_MATCHES],
	runAt: 'document_start',
	main() {
		const generateId = () => crypto.randomUUID();
		const transport = createRuntimeTransport(browser.runtime);
		const reportError = createErrorReportSender({ transport, generateId });

		// 未処理例外・未処理 Promise Rejection を Service Worker に報告して記録する（AC-046）
		installGlobalErrorHandlers({
			target: window,
			report: reportError,
			onReportFailure: reportUnloggedError,
			// ページ側のスクリプトのエラーは記録しない
			shouldReport: createScriptOriginFilter(browser.runtime.getURL('/')),
		});

		const onError = (error: unknown) => {
			reportError('EXCEPTION', error).catch((reportFailure: unknown) =>
				reportUnloggedError(reportFailure, error),
			);
		};

		// 選択中のリソースの読み取り（保護対象の登録、要件 FR-002）。Service Worker からの要求にだけ応答する
		startSelectionReader({ window, runtime: browser.runtime, onError });

		// 削除操作の検知・同期的な遮断・判定の依頼（Drive Adapter、要件 FR-004・FR-005）。
		// ページのオリジンではログを永続保存できないため、Content Script 内の記録は開発者コンソールに出す。
		// 判定の依頼に失敗した場合は Service Worker にエラーとして報告する
		startDriveAdapter({
			window,
			transport,
			logger: createLogger({
				module: 'drive-adapter',
				sink: new ConsoleLogSink(console),
				extensionVersion: browser.runtime.getManifest().version,
				now: Date.now,
				generateId,
			}),
			now: Date.now,
			generateId,
			onError,
		});
	},
});
