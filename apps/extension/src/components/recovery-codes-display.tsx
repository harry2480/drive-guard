import { Button } from '@/src/components/button';
import { useI18n } from '@/src/components/i18n-provider';
import { useEffect, useRef } from 'react';

type RecoveryCodesDisplayProps = {
	/** 発行直後の平文コード。表示を閉じたら呼び出し側で破棄する */
	codes: readonly string[];
	/** 利用者が控えたことを確認して閉じる */
	onDone: () => void;
};

/**
 * 発行したリカバリーコードを一度だけ表示する（要件 FR-017）。
 * コードは保存時にハッシュ化されるため、閉じた後は再表示できないことを明示する。
 */
export function RecoveryCodesDisplay({ codes, onDone }: RecoveryCodesDisplayProps) {
	const { t } = useI18n();
	const headingRef = useRef<HTMLHeadingElement>(null);

	// 発行直後にスクリーンリーダー・キーボード利用者がコードの先頭から読めるようにする
	useEffect(() => {
		headingRef.current?.focus();
	}, []);

	return (
		<section
			aria-labelledby="recovery-codes-title"
			className="flex flex-col gap-2 rounded border border-amber-700 bg-amber-50 p-3 text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-50"
		>
			<h3 id="recovery-codes-title" ref={headingRef} tabIndex={-1} className="font-bold">
				<span aria-hidden="true">! </span>
				{t('recovery.codes.title')}
			</h3>
			<p>{t('recovery.codes.description')}</p>
			<ol
				aria-label={t('recovery.codes.listLabel', { count: codes.length })}
				className="grid list-inside list-decimal gap-1 font-mono select-all sm:grid-cols-2"
			>
				{codes.map((code) => (
					<li key={code}>{code}</li>
				))}
			</ol>
			<div>
				<Button variant="primary" onClick={onDone}>
					{t('recovery.codes.done')}
				</Button>
			</div>
		</section>
	);
}
