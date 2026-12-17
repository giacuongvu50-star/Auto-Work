// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Button } from './button';
afterEach(cleanup);
it('处理中明确反馈并阻止重复触发，结束后恢复', () => {
  const click = vi.fn();
  const { rerender } = render(<Button loading onClick={click}>保存中…</Button>);
  const button = screen.getByRole('button', { name: '保存中…' });
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute('aria-busy', 'true');
  fireEvent.click(button); expect(click).not.toHaveBeenCalled();
  rerender(<Button onClick={click}>保存</Button>);
  expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '保存' })); expect(click).toHaveBeenCalledTimes(1);
});
it('链接形式的处理中按钮也不能通过键盘或点击执行原链接', () => {
  const click = vi.fn();
  render(<Button asChild loading><a href="/test" onClick={click}>打开</a></Button>);
  const link = screen.getByRole('link', { name: '打开' });
  expect(link).toHaveAttribute('aria-disabled', 'true');
  expect(fireEvent.click(link)).toBe(false);
  expect(click).not.toHaveBeenCalled();
});
