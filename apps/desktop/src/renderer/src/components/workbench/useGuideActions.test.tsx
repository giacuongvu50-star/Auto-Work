// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { ChatItem } from '@/components/chat/ChatPanel';
import { ChatProvider, useChat, type ChatContextValue } from '@/components/chat/ChatProvider';
import { ViewContextProvider } from '@/components/chat/ViewContextProvider';
import { WorkbenchStateProvider } from '@/components/workbench/useWorkbenchState';
import { STRATEGY_CONFIRMED_CONTINUATION, type Strategy } from '@gravity/core';
import { useGuideActions } from './useGuideActions';

const strategy = {
  id: 's-1', profileId: 'p-1', kind: 'product', positioning: '给独立开发者的工具',
  personas: [], sellingPoints: [], topicDirections: ['定位'], channelPriority: ['xiaohongshu'],
  goals30d: [], cadence: [], confirmedAt: 1,
} as unknown as Strategy;

const unconfirmed = { ...strategy, confirmedAt: 0 } as Strategy;

function setup(overrides: Partial<Parameters<typeof useGuideActions>[0]> = {}) {
  const chat = { items: [], busy: false, currentSessionId: 'sess-1', send: vi.fn() } as unknown as ChatContextValue;
  const setPage = vi.fn();
  const setCommandTask = vi.fn();
  const onCloseAssistant = vi.fn();
  const onDiscussDirection = vi.fn();
  const onClearDirectionDiscussion = vi.fn();
  const hook = renderHook((props: Partial<Parameters<typeof useGuideActions>[0]>) => useGuideActions({
    profileId: 'p-1', strategy, chat, planRunning: false,
    setPage, setCommandTask, onCloseAssistant, onDiscussDirection, onClearDirectionDiscussion,
    ...props,
  }), { initialProps: overrides });
  return { ...hook, chat, setPage, setCommandTask, onCloseAssistant, onDiscussDirection, onClearDirectionDiscussion };
}

beforeEach(() => {
  (window as unknown as { gravity: unknown }).gravity = { workbench: { recomputePlan: vi.fn().mockResolvedValue({ started: true }) } };
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('引导动作只有一个执行入口', () => {
  it('plan 用当前会话原文预填，不换页', async () => {
    const { result, chat, setPage } = setup();
    chat.items = [
      { id: 'm1', kind: 'user', content: '我想先做三条抖音视频' },
      { id: 'm2', kind: 'assistant', content: '可以，先定第一条' },
    ] as ChatItem[];
    await act(async () => { await result.current.run({ kind: 'plan', label: '创建/定制计划' }); });
    expect(window.gravity.workbench.recomputePlan).toHaveBeenCalledWith({
      profileId: 'p-1',
      instructions: '我：我想先做三条抖音视频\n\n合伙人：可以，先定第一条',
    });
    expect(setPage).not.toHaveBeenCalled();
  });

  it('plan 在方向未确认时给出可读原因，不触发重算', async () => {
    const { result } = setup({ strategy: unconfirmed });
    await expect(result.current.run({ kind: 'plan', label: '创建/定制计划' })).rejects.toThrow('请先确认推广方向');
    expect(window.gravity.workbench.recomputePlan).not.toHaveBeenCalled();
  });

  it('plan 正在执行时不重复触发', async () => {
    const { result } = setup({ planRunning: true });
    await result.current.run({ kind: 'plan', label: '创建/定制计划' });
    expect(window.gravity.workbench.recomputePlan).not.toHaveBeenCalled();
  });

  it('review-strategy 在当前页面打开核对层，不换页', async () => {
    const { result, setPage } = setup();
    await act(async () => { await result.current.run({ kind: 'review-strategy', label: '查看并确认方向', strategyId: 's-1' }); });
    expect(result.current.reviewOpen).toBe(true);
    expect(setPage).not.toHaveBeenCalled();
  });

  it('行动卡事件也能打开核对层；没有方向时不拦截，保留原回退', async () => {
    const { result, rerender } = setup();
    act(() => { expect(window.dispatchEvent(new CustomEvent('gravity:review-strategy', { cancelable: true }))).toBe(false); });
    expect(result.current.reviewOpen).toBe(true);
    rerender({ strategy: null });
    await act(async () => {});
    act(() => { expect(window.dispatchEvent(new CustomEvent('gravity:review-strategy', { cancelable: true }))).toBe(true); });
  });

  it('chat 动作带页面上下文与选中任务，并回到对话页', async () => {
    const { result, chat, setPage } = setup();
    await result.current.run(
      { kind: 'chat', label: '带我梳理这篇内容', message: '先问我一个问题' },
      { chatPage: 'chat', selection: { kind: 'task', id: 't-1', label: '通勤包' } },
    );
    expect(chat.send).toHaveBeenCalledWith('先问我一个问题', [], {
      page: 'chat',
      selection: { kind: 'task', id: 't-1', label: '通勤包' },
    });
    expect(setPage).toHaveBeenCalledWith('chat');
  });

  it('navigate 保留任务、方案与阶段上下文', async () => {
    const { result, setPage, setCommandTask, onCloseAssistant } = setup();
    await result.current.run({ kind: 'navigate', label: '打开这篇任务', page: 'calendar', taskId: 't-1', variantId: 'v-1', taskStage: 'publish' });
    expect(localStorage.getItem('gravity:workshop:guide-task:p-1')).toBe('t-1');
    expect(localStorage.getItem('gravity:workshop:task-stage:t-1')).toBe('publish');
    expect(localStorage.getItem('gravity:workshop:task-variant:t-1')).toBe('v-1');
    expect(setCommandTask).toHaveBeenCalledWith(expect.objectContaining({ taskId: 't-1', profileId: 'p-1' }));
    expect(onCloseAssistant).toHaveBeenCalled();
    expect(setPage).toHaveBeenCalledWith('calendar');
  });

  it('navigate 被未保存编辑拦下时不跳转', async () => {
    const { result, setPage } = setup();
    const block = (event: Event) => event.preventDefault();
    window.addEventListener('gravity:before-content-handoff', block);
    try {
      await expect(result.current.run({ kind: 'navigate', label: '打开这篇任务', page: 'calendar', taskId: 't-1' }))
        .rejects.toThrow('请先保存或取消当前编辑');
      expect(setPage).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('gravity:before-content-handoff', block);
    }
  });

  it('切换工作空间后关闭核对层', async () => {
    const { result, rerender } = setup();
    await act(async () => { await result.current.run({ kind: 'review-strategy', label: '查看并确认方向', strategyId: 's-1' }); });
    expect(result.current.reviewOpen).toBe(true);
    rerender({ profileId: 'p-2' });
    await act(async () => {});
    expect(result.current.reviewOpen).toBe(false);
  });
});

/** 核对弹层由 dispatcher 托管后，确认动作也必须走同一条续聊链路。 */
function GuideHost({ onPage }: { onPage: (page: string) => void }) {
  const chat = useChat();
  const actions = useGuideActions({
    profileId: 'p-1', strategy: unconfirmed, chat, planRunning: false,
    setPage: onPage as never, setCommandTask: vi.fn(), onCloseAssistant: vi.fn(),
    onDiscussDirection: vi.fn(), onClearDirectionDiscussion: vi.fn(),
  });
  return <>
    <button onClick={() => void actions.run({ kind: 'review-strategy', label: '查看并确认方向', strategyId: 's-1' })}>打开核对</button>
    {actions.dialog}
  </>;
}

it('核对弹层确认后只续聊一次，成功后回到对话页', async () => {
  const profile = { id: 'p-1', kind: 'product', name: '产品', problem: '问题', targetUsers: '用户' };
  const state = { line: 'product', profile, diagnosis: null, strategy: unconfirmed, providerName: 'mock', recomputeStatus: null };
  const confirmedState = { ...state, strategy: { ...unconfirmed, confirmedAt: 1 } };
  const chatSend = vi.fn().mockResolvedValue(undefined);
  const confirmStrategy = vi.fn().mockResolvedValue(confirmedState);
  const setPage = vi.fn();
  (window as unknown as { gravity: unknown }).gravity = {
    chat: {
      autoArchive: vi.fn().mockResolvedValue({ count: 0 }),
      listSessions: vi.fn().mockResolvedValue([]),
      history: vi.fn().mockResolvedValue({ sessionId: 'sess-1', messages: [] }),
      newSession: vi.fn().mockResolvedValue({ sessionId: 'sess-new', title: '新会话' }),
      send: chatSend, cancel: vi.fn(),
      onEvent: vi.fn().mockReturnValue(() => {}), onFollowup: vi.fn().mockReturnValue(() => {}),
    },
    workbench: {
      state: vi.fn().mockResolvedValue(state),
      confirmStrategy,
      recomputePlan: vi.fn().mockResolvedValue({ started: true }),
      recomputeStatus: vi.fn().mockResolvedValue(null),
      staleInfo: vi.fn().mockResolvedValue({ strategy: { stale: false } }),
    },
  };
  render(<ViewContextProvider><WorkbenchStateProvider><ChatProvider><GuideHost onPage={setPage} /></ChatProvider></WorkbenchStateProvider></ViewContextProvider>);
  fireEvent.click(screen.getByRole('button', { name: '打开核对' }));
  expect(await screen.findByText('核对方向')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '确认采用这个方向' }));
  await waitFor(() => expect(confirmStrategy).toHaveBeenCalledExactlyOnceWith('s-1'));
  await waitFor(() => expect(chatSend).toHaveBeenCalledOnce());
  expect(chatSend).toHaveBeenCalledWith(STRATEGY_CONFIRMED_CONTINUATION, [], { page: 'chat' });
  expect(setPage).toHaveBeenCalledWith('chat');
});
