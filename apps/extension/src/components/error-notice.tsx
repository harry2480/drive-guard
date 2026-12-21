import { useI18n } from '@/src/components/i18n-provider';
import type { ReactNode } from 'react';

type ErrorNoticeProps = {
	/** プログラムで判定するためのエラーコード（要件 9章） */
	code: string;
	/** 利用者向けの説明。理由と次に取れる行動を書く */
	description: string;
	/** 再試行ボタンなどの操作 */
	children?: ReactNode;
};

/**
 * エラーコードと利用者向け説明を併記するエラー表示（要件 13.5）。
 * role="alert" でスクリーンリーダーに即時通知し、色に加えて記号と見出しでエラーであることを示す。
 */
export function ErrorNotice({ code, description, children }: ErrorNoticeProps) {
	const { t } = useI18n();
	return (
		<div
			role="alert"
			className="flex flex-col gap-1 rounded border border-red-700 bg-red-50 p-3 text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100"
		>
			<p className="flex items-center gap-1 font-bold">
				<span aria-hidden="true">✕</span>
				{t('error.title')}
			</p>
			<p>{description}</p>
			<p className="text-xs">
				{t('error.codeLabel')}: <code className="font-mono select-all">{code}</code>
			</p>
			{children}
		</div>
	);
}
