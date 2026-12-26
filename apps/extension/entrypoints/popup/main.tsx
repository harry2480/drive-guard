import { ExtensionPage } from '@/src/components/extension-page';
import { PopupPage } from '@/src/components/popup-page';
import { createBrowserUiContext } from '@/src/dashboard/browser-dashboard';
import { installLoggerErrorCapture } from '@/src/logging/global-error-handler';
import { createPersistentLogger } from '@/src/logging/persistent-logger';
import {
	createSelectionRegistrationGateway,
	SELECTION_REGISTRATION_PORT_NAME,
} from '@/src/operations/selection-registration-port';
import { createInMemoryGeneralSettingsStore } from '@/src/storage/in-memory-general-settings-store';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/src/assets/tailwind.css';

const extensionVersion = browser.runtime.getManifest().version;

// 未処理例外・未処理 Promise Rejection を記録する（AC-046）
installLoggerErrorCapture({
	target: window,
	logger: createPersistentLogger({ module: 'popup', extensionVersion }),
	executionContext: 'extension-page',
});

const root = document.getElementById('root');
if (!root) {
	throw new Error('root 要素が見つかりません');
}

const ui = createBrowserUiContext('ui.popup', extensionVersion);

// 選択中のリソースの登録（FR-002）。読み取りと登録は Service Worker が行う。
// tabs 権限は使わず、タブの ID だけを取得する（URL・タイトルは読まない）
const selectionRegistration = createSelectionRegistrationGateway({
	connect: () => browser.runtime.connect({ name: SELECTION_REGISTRATION_PORT_NAME }),
	getActiveTabId: async () => {
		const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
		return tab?.id ?? null;
	},
	generateId: () => crypto.randomUUID(),
});

// 一般設定の永続化は設定ストア（#29）で chrome.storage.local 実装に差し替える
createRoot(root).render(
	<StrictMode>
		<ExtensionPage store={createInMemoryGeneralSettingsStore()} titleKey="page.popup.title">
			<PopupPage
				loadState={ui.loadExtensionState}
				logger={ui.logger}
				dashboardUrl={browser.runtime.getURL('/dashboard.html')}
				settingsUrl={browser.runtime.getURL('/options.html')}
				setupUrl={browser.runtime.getURL('/setup.html')}
				selectionRegistration={selectionRegistration}
			/>
		</ExtensionPage>
	</StrictMode>,
);
