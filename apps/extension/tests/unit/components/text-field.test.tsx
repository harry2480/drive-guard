// @vitest-environment happy-dom
import { TextField } from '@/src/components/text-field';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	cleanup();
});

describe('TextField', () => {
	it('ラベルと説明文を入力欄に関連付ける', () => {
		render(<TextField label="モジュール" description="発生元" value="" onChange={() => {}} />);
		const input = screen.getByRole('textbox', { name: 'モジュール' });
		const describedBy = input.getAttribute('aria-describedby');
		expect(describedBy && document.getElementById(describedBy)?.textContent).toBe('発生元');
	});

	it('キーボード入力の値を通知する', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		render(<TextField label="フリーワード" value="" onChange={onChange} />);
		await user.type(screen.getByLabelText('フリーワード'), 'a');
		expect(onChange).toHaveBeenCalledWith('a');
	});
});
