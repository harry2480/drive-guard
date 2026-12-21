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
		files: ['**/*.cjs'],
		languageOptions: { sourceType: 'commonjs', globals: globals.node },
	},
	prettier,
);
