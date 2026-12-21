import { GeneralSettingsProvider } from '@/src/components/general-settings-provider';
import { LocalizedPageShell } from '@/src/components/localized-page-shell';
import type { MessageKey } from '@/src/i18n/messages';
import type { GeneralSettingsStore } from '@/src/types/general-settings';
import type { ReactNode } from 'react';

type ExtensionPageProps = {
	store: GeneralSettingsStore;
	titleKey: MessageKey;
	children?: ReactNode;
};

/** 拡張機能ページの共通ルート。一般設定（言語・テーマ）を適用した外枠を描画する */
export function ExtensionPage({ store, titleKey, children }: ExtensionPageProps) {
	return (
		<GeneralSettingsProvider store={store}>
			<LocalizedPageShell titleKey={titleKey}>{children}</LocalizedPageShell>
		</GeneralSettingsProvider>
	);
}
