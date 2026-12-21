import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
	globalIgnores([
		'**/node_modules/',
		'**/.wxt/',
		'**/.output/',
		'**/coverage/',
		'**/dist/',
		'.claude/',
	]),
	js.configs.recommended,
	tseslint.configs.recommended,
	{
		files: ['apps/extension/**/*.{ts,tsx}'],
		plugins: { 'react-hooks': reactHooks },
		rules: reactHooks.configs.recommended.rules,
		languageOptions: {
			globals: { ...globals.browser, ...globals.webextensions },
		},
	},
	{
		// Phase 0 の実機検証用プローブ（製品に含めない素の JavaScript）
		files: ['tools/drive-probe/**/*.js'],
		languageOptions: {
			sourceType: 'script',
			globals: { ...globals.browser, ...globals.webextensions },
		},
	},
	{
		files: ['tools/drive-probe/**/*.mjs'],
		languageOptions: { globals: globals.node },
	},
	{
		files: ['**/*.cjs'],
		languageOptions: { sourceType: 'commonjs', globals: globals.node },
	},
	prettier,
);
