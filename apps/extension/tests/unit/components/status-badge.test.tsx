// @vitest-environment happy-dom
import { StatusBadge } from '@/src/components/status-badge';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);

describe('StatusBadge', () => {
	it('状態ごとに異なる記号と文言を表示し、色だけに頼らない', () => {
		const tones = ['success', 'info', 'warning', 'error'] as const;
		const icons = tones.map((tone) => {
			const { container } = render(<StatusBadge tone={tone} label={`状態-${tone}`} />);
			expect(screen.getByText(`状態-${tone}`)).toBeTruthy();
			return container.querySelector('[aria-hidden="true"]')?.textContent;
		});
		expect(new Set(icons).size).toBe(tones.length);
	});

	it('記号は読み上げ対象から外し、文言だけを読み上げる', () => {
		const { container } = render(<StatusBadge tone="warning" label="一部機能に異常あり" />);
		const icon = container.querySelector('[aria-hidden="true"]');
		expect(icon?.textContent).toBe('!');
		expect(container.textContent).toBe('!一部機能に異常あり');
	});
});
