import type { ReactNode } from 'react';

type PageShellProps = {
	title: string;
	children?: ReactNode;
};

export function PageShell({ title, children }: PageShellProps) {
	return (
		<main className="min-w-80 p-4 font-sans text-sm text-gray-900">
			<h1 className="text-base font-bold">{title}</h1>
			{children}
		</main>
	);
}
