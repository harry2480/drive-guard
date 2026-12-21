import { useI18n } from '@/src/components/i18n-provider';
import { PageShell } from '@/src/components/page-shell';
import type { MessageKey } from '@/src/i18n/messages';
import { type ReactNode, useEffect } from 'react';

type LocalizedPageShellProps = {
	titleKey: MessageKey;
	children?: ReactNode;
};

/** 表示言語に合わせて見出しと文書タイトルを切り替える PageShell */
export function LocalizedPageShell({ titleKey, children }: LocalizedPageShellProps) {
	const { t } = useI18n();
	const title = t(titleKey);

	useEffect(() => {
		document.title = `${t('app.name')} - ${title}`;
	}, [t, title]);

	return <PageShell title={title}>{children}</PageShell>;
}
