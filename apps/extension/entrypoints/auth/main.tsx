import { AuthRequestPage } from '@/src/components/auth-request-page';
import { ExtensionPage } from '@/src/components/extension-page';
import { installLoggerErrorCapture } from '@/src/logging/global-error-handler';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import { createUnavailableAuthRequestGateway } from '@/src/operations/auth-request-gateway';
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

// 認証要求の取得・認証・キャンセルは、Service Worker の操作処理フロー（#48）で
// runtime messaging を使う実装に差し替える。それまでは認証できない（Fail Closed）
// 一般設定の永続化は設定ストア（#29）で chrome.storage.local 実装に差し替える
createRoot(root).render(
	<StrictMode>
		<ExtensionPage store={createInMemoryGeneralSettingsStore()} titleKey="page.auth.title">
			<AuthRequestPage
				gateway={createUnavailableAuthRequestGateway()}
				logger={logger}
				onClose={() => window.close()}
			/>
		</ExtensionPage>
	</StrictMode>,
);
