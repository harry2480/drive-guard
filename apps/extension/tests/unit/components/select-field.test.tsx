// @vitest-environment happy-dom
import { SelectField } from '@/src/components/select-field';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(cleanup);

const OPTIONS = [
	{ value: 'a', label: '選択肢A' },
	{ value: 'b', label: '選択肢B' },
] as const;

describe('SelectField', () => {
	it('ラベルと説明文が選択欄に関連付けられている', () => {
		render(
			<SelectField
				label="項目"
				description="説明文"
				value="a"
				options={OPTIONS}
				onChange={vi.fn()}
			/>,
		);
		const select = screen.getByRole('combobox', { name: '項目' });
		const describedBy = select.getAttribute('aria-describedby');
		expect(describedBy).toBeTruthy();
		expect(document.getElementById(describedBy ?? '')?.textContent).toBe('説明文');
	});

	it('説明文がなければ aria-describedby を付けない', () => {
		render(<SelectField label="項目" value="a" options={OPTIONS} onChange={vi.fn()} />);
		expect(screen.getByRole('combobox', { name: '項目' }).hasAttribute('aria-describedby')).toBe(
			false,
		);
	});

	it('キーボードで選択を変更すると選んだ値を通知する', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		render(<SelectField label="項目" value="a" options={OPTIONS} onChange={onChange} />);
		await user.tab();
		const select = screen.getByRole('combobox', { name: '項目' });
		expect(document.activeElement).toBe(select);
		await user.selectOptions(select, 'b');
		expect(onChange).toHaveBeenCalledWith('b');
	});
});
