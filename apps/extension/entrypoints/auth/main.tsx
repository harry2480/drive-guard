import { AuthRequestPage } from '@/src/components/auth-request-page';
import { ExtensionPage } from '@/src/components/extension-page';
import { installLoggerErrorCapture } from '@/src/logging/global-error-handler';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import { createUnavailableAuthRequestGateway } from '@/src/operations/auth-request-gateway';
import {
	AUTH_REQUEST_PORT_NAME,
	createPortAuthRequestGateway,
	readAuthRequestId,
} from '@/src/operations/auth-request-port';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/src/assets/tailwind.css';

const logger = createPersistentLogger({
	module: 'auth',
	extensionVersion: browser.runtime.getManifest().version,
});

// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
installLoggerErrorCapture({ target: window, logger, executionContext: 'extension-page' });

const root = document.getElementById('root');
if (!root) {
	throw new Error('root 要素が見つかりません');
}

// 認証要求の取得・認証・キャンセルは、Service Worker の操作処理フロー（#48）にポートで接続して行う。
// パスワードは Service Worker へだけ送り、Content Script には渡さない。
// URL に有効な認証要求 ID がない場合は認証できない（Fail Closed）
const requestId = readAuthRequestId(window.location.search);
const gateway =
	requestId === null
		? createUnavailableAuthRequestGateway()
		: createPortAuthRequestGateway({
				connect: () => browser.runtime.connect({ name: AUTH_REQUEST_PORT_NAME }),
				requestId,
				generateId: () => crypto.randomUUID(),
			});

// 一般設定の永続化は設定ストア（#29）で chrome.storage.local 実装に差し替える
createRoot(root).render(
	<StrictMode>
		<ExtensionPage store={createInMemoryGeneralSettingsStore()} titleKey="page.auth.title">
			<AuthRequestPage gateway={gateway} logger={logger} onClose={() => window.close()} />
		</ExtensionPage>
	</StrictMode>,
);
