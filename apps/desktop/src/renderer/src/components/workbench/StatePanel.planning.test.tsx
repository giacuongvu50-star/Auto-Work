// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { ProductProfile, ProductStrategy } from '@gravity/core';
import StatePanel, { type WbState } from './StatePanel';

const profile = {
  kind: 'product', id: 'p1', name: '产品', problem: '问题', targetUsers: '用户', scenarios: '场景', createdAt: 1, updatedAt: 1,
} as ProductProfile;

const strategy = {
  kind: 'product', id: 's1', profileId: 'p1', positioning: '给独立开发者的工具', personas: ['独立开发者'], sellingPoints: [],
  channelPriority: ['xiaohongshu'], goals30d: [], topicDirections: ['定位'], cadence: [], createdAt: 1, confirmedAt: 1,
} as ProductStrategy;

function renderPanel(overrides: Partial<WbState> = {}, props: { planBusy?: boolean; planError?: string } = {}) {
  const state: WbState = { line: 'product', profile, diagnosis: null, strategy, providerName: 'deepseek', recomputeStatus: null, ...overrides };
  const onReviewStrategy = vi.fn();
  const onCreatePlan = vi.fn();
  const onPreset = vi.fn();
  render(<StatePanel
    state={state}
    onPreset={onPreset}
    onUpdateProfile={vi.fn()}
    onConfirmStrategy={vi.fn()}
    onReset={vi.fn()}
    onNavigate={vi.fn()}
    onReviewStrategy={onReviewStrategy}
    onCreatePlan={onCreatePlan}
    planBusy={props.planBusy}
    planError={props.planError}
  />);
  return { onReviewStrategy, onCreatePlan, onPreset };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('工作台内的方向与计划入口', () => {
  it('查看策略打开工作台内核对，不跳到定位与规划', () => {
    const { onReviewStrategy } = renderPanel();
    fireEvent.click(screen.getByText('查看策略'));
    expect(onReviewStrategy).toHaveBeenCalledOnce();
  });

  it('已确认方向时直接创建定制计划，不发送聊天预设', () => {
    const { onCreatePlan, onPreset } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '创建/定制计划' }));
    expect(onCreatePlan).toHaveBeenCalledOnce();
    expect(onPreset).not.toHaveBeenCalled();
  });

  it('计划整理中禁用重复入口', () => {
    renderPanel({}, { planBusy: true });
    const button = screen.getByRole('button', { name: '正在整理已聊定的安排…' });
    expect(button).toBeDisabled();
  });

  it('计划整理失败在工作台内显示原因', () => {
    renderPanel({}, { planError: '连接中断' });
    expect(screen.getByRole('alert')).toHaveTextContent('连接中断');
  });

  it('方向未确认时不提供计划入口', () => {
    renderPanel({ strategy: { ...strategy, confirmedAt: 0 } as ProductStrategy });
    expect(screen.queryByRole('button', { name: '创建/定制计划' })).toBeNull();
  });
});
