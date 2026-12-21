import type { ReactNode } from 'react';

type PageShellProps = {
	title: string;
	children?: ReactNode;
};

/** 拡張機能ページ共通の外枠。ライト・ダーク両方の配色を持つ */
export function PageShell({ title, children }: PageShellProps) {
	return (
		<main className="min-h-screen min-w-80 bg-white p-4 font-sans text-sm text-gray-900 dark:bg-gray-950 dark:text-gray-100">
			<h1 className="text-base font-bold">{title}</h1>
			{children}
		</main>
	);
}
