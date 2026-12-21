import { CONTENT_SCRIPT_MATCHES } from '@/src/config/manifest-permissions';
import {
	createScriptOriginFilter,
	installGlobalErrorHandlers,
	reportUnloggedError,
} from '@/src/logging/global-error-handler';
import { createErrorReportSender } from '@/src/messaging/error-report';
import { createRuntimeTransport } from '@/src/messaging/runtime-messaging';

export default defineContentScript({
	matches: [...CONTENT_SCRIPT_MATCHES],
	runAt: 'document_start',
	main() {
		// 未処理例外・未処理 Promise Rejection を Service Worker に報告して記録する（AC-046）
		installGlobalErrorHandlers({
			target: window,
			report: createErrorReportSender({
				transport: createRuntimeTransport(browser.runtime),
				generateId: () => crypto.randomUUID(),
			}),
			onReportFailure: reportUnloggedError,
			// ページ側のスクリプトのエラーは記録しない
			shouldReport: createScriptOriginFilter(browser.runtime.getURL('/')),
		});
		// Google Drive 上の削除操作の検知は Drive Adapter の Issue で実装する
	},
});
