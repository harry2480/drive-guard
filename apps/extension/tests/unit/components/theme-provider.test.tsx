// @vitest-environment happy-dom
import { ThemeProvider } from '@/src/components/theme-provider';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeMatchMedia } from '../helpers/fake-match-media';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	document.documentElement.classList.remove('dark');
});

const isDark = () => document.documentElement.classList.contains('dark');

describe('ThemeProvider', () => {
	it('system の場合は OS のテーマ設定に追従し、変更にも追従する', () => {
		const media = installFakeMatchMedia(false);
		render(<ThemeProvider preference="system">本文</ThemeProvider>);
		expect(isDark()).toBe(false);
		expect(document.documentElement.style.colorScheme).toBe('light');

		act(() => media.setDark(true));
		expect(isDark()).toBe(true);
		expect(document.documentElement.style.colorScheme).toBe('dark');
	});

	it('ライト・ダークを明示した場合は OS のテーマ設定にかかわらず固定する', () => {
		const media = installFakeMatchMedia(true);
		const { rerender } = render(<ThemeProvider preference="light">本文</ThemeProvider>);
		expect(isDark()).toBe(false);

		rerender(<ThemeProvider preference="dark">本文</ThemeProvider>);
		act(() => media.setDark(false));
		expect(isDark()).toBe(true);
	});
});
