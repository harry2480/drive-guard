import { PageShell } from '@/src/components/page-shell';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/src/assets/tailwind.css';

const root = document.getElementById('root');
if (!root) {
	throw new Error('root 要素が見つかりません');
}

createRoot(root).render(
	<StrictMode>
		<PageShell title="ポップアップ" />
	</StrictMode>,
);
