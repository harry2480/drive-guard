import type { ButtonHTMLAttributes } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger';

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & {
	variant?: ButtonVariant;
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
	primary:
		'border-transparent bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-500 dark:text-gray-950 dark:hover:bg-blue-400',
	secondary:
		'border-gray-400 bg-white text-gray-900 hover:bg-gray-100 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800',
	danger:
		'border-transparent bg-red-700 text-white hover:bg-red-800 dark:bg-red-500 dark:text-gray-950 dark:hover:bg-red-400',
};

/**
 * 共通ボタン。ネイティブの button 要素なのでキーボードで操作でき、フォーカスリングを常に表示する。
 * 危険な操作（danger）は色に加えて警告アイコンで区別する。
 */
export function Button({ variant = 'primary', type = 'button', children, ...rest }: ButtonProps) {
	return (
		<button
			type={type}
			className={`inline-flex items-center gap-1 rounded border px-3 py-1.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:outline-blue-300 ${VARIANT_CLASSES[variant]}`}
			{...rest}
		>
			{variant === 'danger' && <span aria-hidden="true">⚠</span>}
			{children}
		</button>
	);
}
