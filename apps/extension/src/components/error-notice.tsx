import { useI18n } from '@/src/components/i18n-provider';
import type { ErrorCode } from '@/src/errors/error-codes';
import { getErrorMessage } from '@/src/errors/error-messages';
import type { ReactNode } from 'react';

type ErrorNoticeProps = {
	/** プログラムで判定するためのエラーコード（要件 9章） */
	code: ErrorCode;
	/** 画面ごとの補足。エラーの影響と次に取れる行動を書く */
	detail?: string;
	/** 再試行ボタンなどの操作 */
	children?: ReactNode;
};

/**
 * エラーコードと利用者向け説明を併記するエラー表示（要件 13.5）。
 * 説明はエラーコードに対応する共通メッセージ（src/errors/）を表示言語で引き、画面ごとの補足を添える。
 * role="alert" でスクリーンリーダーに即時通知し、色に加えて記号と見出しでエラーであることを示す。
 */
export function ErrorNotice({ code, detail, children }: ErrorNoticeProps) {
	const { locale, t } = useI18n();
	return (
		<div
			role="alert"
			className="flex flex-col gap-1 rounded border border-red-700 bg-red-50 p-3 text-red-900 dark:border-red-400 dark:bg-red-950 dark:text-red-100"
		>
			<p className="flex items-center gap-1 font-bold">
				<span aria-hidden="true">✕</span>
				{t('error.title')}
			</p>
			<p>{getErrorMessage(code, locale)}</p>
			{detail && <p>{detail}</p>}
			<p className="text-xs">
				{t('error.codeLabel')}: <code className="font-mono select-all">{code}</code>
			</p>
			{children}
		</div>
	);
}
