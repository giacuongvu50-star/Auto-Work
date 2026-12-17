// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { STRATEGY_CONFIRMATION_REQUEST } from '@gravity/core';
import DirectionConfirmBar from './DirectionConfirmBar';

afterEach(cleanup);

describe('方向确认条', () => {
  it('点一下发送确认请求，不需要用户输入固定句子', () => {
    const onSend = vi.fn();
    render(<DirectionConfirmBar onSend={onSend} />);
    fireEvent.click(screen.getByRole('button', { name: /确认这个方向，继续整理/ }));
    expect(onSend).toHaveBeenCalledWith(STRATEGY_CONFIRMATION_REQUEST);
  });

  it('对话忙碌时不可重复触发', () => {
    render(<DirectionConfirmBar busy onSend={vi.fn()} />);
    expect(screen.getByRole('button', { name: /确认这个方向，继续整理/ })).toBeDisabled();
  });
});
