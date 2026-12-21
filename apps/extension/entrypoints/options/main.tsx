import { ExtensionPage } from '@/src/components/extension-page';
import { installLoggerErrorCapture } from '@/src/logging/global-error-handler';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import { GeneralSettingsPage } from '@/src/components/general-settings-page';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/src/assets/tailwind.css';

// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
installLoggerErrorCapture({
	target: window,
	logger: createPersistentLogger({
		module: 'options',
		extensionVersion: browser.runtime.getManifest().version,
	}),
	executionContext: 'extension-page',
});

const root = document.getElementById('root');
if (!root) {
	throw new Error('root 要素が見つかりません');
}

// 一般設定の永続化は設定ストア（#29）で chrome.storage.local 実装に差し替える
createRoot(root).render(
	<StrictMode>
		<ExtensionPage store={createInMemoryGeneralSettingsStore()} titleKey="page.options.title">
			<GeneralSettingsPage />
		</ExtensionPage>
	</StrictMode>,
);
