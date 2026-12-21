// @vitest-environment happy-dom
import { Button } from '@/src/components/button';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(cleanup);

describe('Button', () => {
	it('既定で type="button" のネイティブボタンとして描画される', () => {
		render(<Button>保存</Button>);
		expect(screen.getByRole('button', { name: '保存' }).getAttribute('type')).toBe('button');
	});

	it('キーボード（Tab で移動して Enter・Space）で押せる', async () => {
		const user = userEvent.setup();
		const onClick = vi.fn();
		render(<Button onClick={onClick}>保存</Button>);
		await user.tab();
		expect(document.activeElement).toBe(screen.getByRole('button', { name: '保存' }));
		await user.keyboard('{Enter}');
		await user.keyboard(' ');
		expect(onClick).toHaveBeenCalledTimes(2);
	});

	it('危険な操作は色だけでなく警告アイコンでも区別し、アイコンは読み上げ名に含めない', () => {
		render(<Button variant="danger">削除</Button>);
		const button = screen.getByRole('button', { name: '削除' });
		expect(button.querySelector('[aria-hidden="true"]')?.textContent).toBe('⚠');
	});

	it('無効化されたボタンは押せない', async () => {
		const user = userEvent.setup();
		const onClick = vi.fn();
		render(
			<Button disabled onClick={onClick}>
				保存
			</Button>,
		);
		await user.click(screen.getByRole('button', { name: '保存' }));
		expect(onClick).not.toHaveBeenCalled();
	});
});
