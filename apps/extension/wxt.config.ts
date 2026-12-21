import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import {
	EXTENSION_PAGES_CSP,
	HOST_PERMISSIONS,
	PERMISSIONS,
} from './src/config/manifest-permissions';

export default defineConfig({
	modules: ['@wxt-dev/module-react'],
	vite: () => ({
		plugins: [tailwindcss()],
	}),
	manifest: {
		name: 'Google Drive Guard',
		description: 'Google Drive での削除操作の前に追加認証を求める拡張機能',
		permissions: [...PERMISSIONS],
		host_permissions: [...HOST_PERMISSIONS],
		content_security_policy: {
			extension_pages: EXTENSION_PAGES_CSP,
		},
	},
});
