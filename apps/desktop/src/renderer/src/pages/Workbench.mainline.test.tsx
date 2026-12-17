// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import Workbench from './WorkbenchConversation';
import { ChatProvider } from '@/components/chat/ChatProvider';
import { ViewContextProvider } from '@/components/chat/ViewContextProvider';
import { WorkbenchStateProvider } from '@/components/workbench/useWorkbenchState';

const profile = { kind: 'product', id: 'p-1', name: '产品', problem: '问题', targetUsers: '用户', scenarios: '场景', createdAt: 1, updatedAt: 1 };
const confirmedStrategy = {
  kind: 'product', id: 's-1', profileId: 'p-1', positioning: '给独立开发者的工具', personas: ['独立开发者'], sellingPoints: [],
  channelPriority: ['xiaohongshu'], goals30d: [], topicDirections: ['定位'], cadence: [], createdAt: 1, confirmedAt: 1,
};
const unconfirmedStrategy = { ...confirmedStrategy, confirmedAt: 0 };
const personalProfile = { kind: 'personal', id: 'p-1', name: '小王', background: '上班族', strengths: '记录日常', interests: '职场', timeBudgetHoursPerWeek: 10, resources: '手机', monetizationGoal: '', createdAt: 1, updatedAt: 1 };
const personalDiagnosis = {
  id: 'd-1', profileId: 'p-1', line: 'personal', readiness: 'ready', summary: '可以开始', issues: [],
  trackRecommendations: [
    { trackId: 'work-vlog', trackName: '打工人日常 vlog', reason: '最贴近你原话', fitScore: 92 },
    { trackName: '职场成长', reason: '可以接咨询', fitScore: 84 },
  ],
  createdAt: 1,
};

function setup(guide: Record<string, unknown>, stateOverrides: Record<string, unknown> = {}, messages: unknown[] = []) {
  const onNavigate = vi.fn();
  const guideNavigate = vi.fn().mockResolvedValue(undefined);
  const chatSend = vi.fn();
  const workbenchState = vi.fn().mockResolvedValue({
    line: 'product', profile, diagnosis: null, strategy: confirmedStrategy, providerName: 'mock', recomputeStatus: null, ...stateOverrides,
  });
  (window as unknown as { gravity: unknown }).gravity = {
    chat: {
      autoArchive: vi.fn().mockResolvedValue({ count: 0 }),
      listSessions: vi.fn().mockResolvedValue([]),
      history: vi.fn().mockResolvedValue({ sessionId: 'sess-1', messages }),
      newSession: vi.fn().mockResolvedValue({ sessionId: 'sess-new', title: '新会话' }),
      send: chatSend,
      cancel: vi.fn(),
      onEvent: vi.fn().mockReturnValue(() => {}),
      onFollowup: vi.fn().mockReturnValue(() => {}),
    },
    workbench: {
      guide: vi.fn().mockResolvedValue(guide),
      state: workbenchState,
      recomputeStatus: vi.fn().mockResolvedValue(null),
      recomputePlan: vi.fn().mockResolvedValue({ started: true }),
      staleInfo: vi.fn().mockResolvedValue({ strategy: { stale: false } }),
    },
  };
  render(<ViewContextProvider><WorkbenchStateProvider><ChatProvider><Workbench onOpenSettings={vi.fn()} onNavigate={onNavigate} onGuideNavigate={guideNavigate} /></ChatProvider></WorkbenchStateProvider></ViewContextProvider>);
  return { onNavigate, guideNavigate, chatSend, workbenchState };
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('工作台内的方向与计划主线', () => {
  it('方向核对交给统一 dispatcher，不自行跳定位与规划', async () => {
    const { onNavigate, guideNavigate } = setup({
      profileId: 'p-1', stage: 'strategy', title: '一起核对这份策略', why: '确认受众与节奏', question: '这份方向准确吗？', how: '',
      actions: [
        { kind: 'review-strategy', label: '查看并确认方向', strategyId: 's-1' },
        { kind: 'navigate', label: '打开定位与规划查看', page: 'strategy' },
      ],
    }, { strategy: unconfirmedStrategy });
    fireEvent.click(await screen.findByRole('button', { name: '下一步：查看并确认方向' }));
    expect(guideNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'review-strategy', strategyId: 's-1' }),
    );
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('个人线推荐赛道可以直接点选，不需要再手打', async () => {
    const { guideNavigate } = setup({
      profileId: 'p-1', stage: 'direction', title: '选一个先试的方向', why: '', question: '下面哪个方向更接近你愿意长期分享的内容？', how: '',
      actions: [],
    }, { line: 'personal', profile: personalProfile, diagnosis: personalDiagnosis, strategy: null });
    fireEvent.click(await screen.findByRole('button', { name: /打工人日常 vlog/ }));
    expect(guideNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'chat', message: expect.stringContaining('打工人日常 vlog') }),
      expect.anything(),
    );
    expect(screen.queryByRole('button', { name: /打工人日常 vlog/ })).toBeNull();
  });

  it('助手要求确认方向时，输入区直接出现可点的确认按钮', async () => {
    const { guideNavigate } = setup({
      profileId: 'p-1', stage: 'direction', title: '选一个先试的方向', why: '', question: '', how: '',
      actions: [],
    }, { line: 'personal', profile: personalProfile, diagnosis: personalDiagnosis, strategy: null }, [
      { id: 'a1', sessionId: 'sess-1', role: 'assistant', content: '方向已经聊清楚了。请点「确认这个方向」按钮。', createdAt: 1 },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: /确认这个方向，继续整理/ }));
    expect(guideNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'chat', message: expect.stringContaining('确认这个方向') }),
      expect.anything(),
    );
  });

  it('创建/定制计划交给统一 dispatcher，不换页', async () => {
    const { onNavigate, guideNavigate } = setup({
      profileId: 'p-1', stage: 'plan', title: '先安排一篇能完成的内容', why: '', question: '第一篇想表达什么？', how: '',
      actions: [{ kind: 'plan', label: '创建/定制计划' }],
    }, {}, [
      { id: 'm1', sessionId: 'sess-1', role: 'user', content: '我想先做三条抖音视频', createdAt: 1 },
      { id: 'm2', sessionId: 'sess-1', role: 'assistant', content: '可以，先定第一条', createdAt: 2 },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: '下一步：创建/定制计划' }));
    expect(guideNavigate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'plan' }));
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
