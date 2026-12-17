// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { STRATEGY_CONFIRMATION_REQUEST } from '@gravity/core';
import HandoffBlockedCard from './HandoffBlockedCard';

afterEach(cleanup);

describe('行动卡待确认方向', () => {
  it('点一下就把确认请求发进对话，不需要用户手打，且不会重复发送', () => {
    const onSend = vi.fn();
    render(<HandoffBlockedCard onSend={onSend} />);
    const button = screen.getByRole('button', { name: /确认这个方向，继续整理/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onSend).toHaveBeenCalledOnce();
    expect(onSend).toHaveBeenCalledWith(STRATEGY_CONFIRMATION_REQUEST);
    expect(screen.getByRole('button', { name: /已发送确认/ })).toBeDisabled();
  });

  it('对话忙碌时禁用重复确认', () => {
    render(<HandoffBlockedCard busy onSend={vi.fn()} />);
    expect(screen.getByRole('button', { name: /确认这个方向，继续整理/ })).toBeDisabled();
  });
});
