// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// mock useWorkbenchState:直接给页面一个 stub 状态,避免拉 workbench.state IPC + chat.onEvent
const applyMock = vi.fn();
let mockState: unknown = null;
let mockError: string | null = null;
const refreshMock=vi.fn();
vi.mock("@/components/workbench/useWorkbenchState", () => ({
  useWorkbenchState: () => ({ state: mockState, apply: applyMock, error:mockError, refresh: refreshMock }),
}));

import { authorizedChatTools } from '@gravity/core';
import type { Strategy } from "@gravity/core";
vi.mock("./PlanBoard", () => ({ default: () => null }));
import GrowthStrategy from "./GrowthStrategy";

/**
 * §3 段(评审 #XXX):GrowthStrategy stale banner 集成测试。
 *
 * 沿 PR #234 的 jsdom + manual IPC mock 模式。覆盖:
 *   1. stale=false → banner 不渲染
 *   2. stale=true → banner 显示原因 + 重算按钮
 *   3. 点重算 → 调 workbench.recomputeStrategy,失败时显示 error
 *   4. 空态(strategy=null) → banner 不渲染
 */

function makeStrategy(): Strategy {
  return {
    kind: "product",
    id: "strat-1",
    profileId: "p-1",
    positioning: "一句话定位",
    personas: ["开发者"],
    sellingPoints: ["AI 辅助"],
    channelPriority: ["xiaohongshu", "zhihu"],
    goals30d: [{ metric: "粉丝", target: "1000" }],
    topicDirections: ["痛点"],
    cadence: [{ channel: "xiaohongshu", perWeek: 3 }],
    confirmedAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
  } as Strategy;
}

function setupGravityMock(staleInfo: { strategy: { stale: boolean; reasons: string[] } }) {
  const workbenchState = vi.fn().mockResolvedValue({
    line: "product",
    profile: null,
    diagnosis: null,
    strategy: null,
    providerName: "mock",
    recomputeStatus: null,
  });
  const workbenchStaleInfo = vi.fn().mockResolvedValue({
    strategy: staleInfo.strategy,
    plan: { stale: false, reasons: [] },
  });
  // 评审 #XXX:recompute 改 fire-and-forget,IPC 立即返 { started: true }
  const workbenchRecomputeStrategy = vi.fn().mockResolvedValue({ started: true });
  const workbenchRecomputeStatus = vi.fn().mockResolvedValue(null);
  const workbenchConfirmStrategy = vi.fn().mockResolvedValue({});
  const chatOnEvent = vi.fn().mockReturnValue(() => {});

  (window as unknown as { gravity: unknown }).gravity = {
    workbench: {
      state: workbenchState,
      updateProfile: vi.fn(),
      reset: vi.fn(),
      confirmStrategy: workbenchConfirmStrategy,
      staleInfo: workbenchStaleInfo,
      recomputeStrategy: workbenchRecomputeStrategy,
      recomputePlan: vi.fn(),
      recomputeStatus: workbenchRecomputeStatus,
    },
    chat: { onEvent: chatOnEvent },
  };
  return {
    workbenchStaleInfo,
    workbenchRecomputeStrategy,
    workbenchRecomputeStatus,
    workbenchConfirmStrategy,
    chatOnEvent,
  };
}

describe("GrowthStrategy(评审 #XXX — strategy stale banner)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState = null;
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("stale=false 时 banner 不渲染(无 StaleBanner DOM)", async () => {
    mockState = { strategy: makeStrategy() };
    setupGravityMock({ strategy: { stale: false, reasons: [] } });
    render(<GrowthStrategy onNavigate={vi.fn()} />);
    expect(await screen.findByText("推广方向")).toBeInTheDocument();
    // 验证 workbench.staleInfo 至少调过一次
    await waitFor(() => expect(screen.getByText("推广策略卡")).toBeInTheDocument());
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/重新生成策略/)).toBeNull();
  });

  it("stale=true 时 banner 显示原因 + 重算按钮", async () => {
    mockState = { strategy: makeStrategy() };
    setupGravityMock({
      strategy: {
        stale: true,
        reasons: ["档案自策略生成后被更新", "诊断自策略生成后更新"],
      },
    });
    render(<GrowthStrategy onNavigate={vi.fn()} />);
    // banner 文案
    expect(await screen.findByText(/当前策略可能已过期/)).toBeInTheDocument();
    expect(screen.getByText("档案自策略生成后被更新")).toBeInTheDocument();
    expect(screen.getByText("诊断自策略生成后更新")).toBeInTheDocument();
    // 重算按钮存在
    expect(screen.getByRole("button", { name: /重新生成策略/ })).toBeInTheDocument();
  });

  it("点重算按钮 → 调 workbench.recomputeStrategy IPC", async () => {
    mockState = { strategy: makeStrategy() };
    const m = setupGravityMock({
      strategy: { stale: true, reasons: ["档案自策略生成后被更新"] },
    });
    render(<GrowthStrategy onNavigate={vi.fn()} />);
    const btn = await screen.findByRole("button", { name: /重新生成策略/ });
    fireEvent.click(btn);
    await waitFor(() => expect(m.workbenchRecomputeStrategy).toHaveBeenCalled());
  });

  it("重算 IPC 抛错 → IPC 仍被调(错误由全局 RecomputeIndicator 展示,banner 不再行内展示)", async () => {
    // 评审 #XXX 之后:recompute 改 fire-and-forget,IPC 立即返 { started: true };
    // banner 不再有 busy / error 状态。错误由 RecomputeIndicator 显示。
    // 这里只锁住「点 banner 按钮 → 调 IPC」这一行为,错误展示在 RecomputeIndicator.test.tsx 测。
    mockState = { strategy: makeStrategy() };
    const m = setupGravityMock({
      strategy: { stale: true, reasons: ["档案自策略生成后被更新"] },
    });
    m.workbenchRecomputeStrategy.mockResolvedValue({ started: true });
    render(<GrowthStrategy onNavigate={vi.fn()} />);
    const btn = await screen.findByRole("button", { name: /重新生成策略/ });
    fireEvent.click(btn);
    await waitFor(() => expect(m.workbenchRecomputeStrategy).toHaveBeenCalled());
    // banner 内不再显示行内红字(由 RecomputeIndicator 全局显示)
    expect(screen.queryByText(/重算失败/)).toBeNull();
  });

  it("空态(strategy=null)时 banner 不渲染(无 strategy 谈不到过期)", async () => {
    mockState = { strategy: null };
    // stale-info 仍然会调,但即使 stale=true 也不显示(组件外层 return null)
    setupGravityMock({
      strategy: { stale: true, reasons: ["档案自策略生成后被更新"] },
    });
    render(<GrowthStrategy onNavigate={vi.fn()} />);
    // 空态文案出现
    expect(await screen.findByText(/还没有策略 \/ 定位方案/)).toBeInTheDocument();
    // 但 banner 不渲染
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("确认携带用户正在查看的策略版本，避免确认后台已替换的策略", async () => {
    mockState = { strategy: { ...makeStrategy(), confirmedAt: undefined } };
    const m = setupGravityMock({ strategy: { stale: false, reasons: [] } });
    render(<GrowthStrategy onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "确认策略" }));
    await waitFor(() => expect(m.workbenchConfirmStrategy).toHaveBeenCalledWith("strat-1"));
  });

  it("对话处理中不能确认并发送后续请求", async () => {
    mockState = { profile: { id: 'p-1' }, strategy: { ...makeStrategy(), confirmedAt: undefined } };
    const m = setupGravityMock({ strategy: { stale: false, reasons: [] } });
    const start = vi.fn();
    render(<GrowthStrategy onNavigate={vi.fn()} onStart={start} chatBusy />);
    const button = await screen.findByRole('button', { name: '确认策略' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(m.workbenchConfirmStrategy).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("确认等待期间切换档案，不覆盖新状态或发送续聊", async () => {
    mockState = { profile: { id: 'p-1' }, strategy: { ...makeStrategy(), confirmedAt: undefined } };
    const m = setupGravityMock({ strategy: { stale: false, reasons: [] } });
    let resolve!: (value: unknown) => void;
    m.workbenchConfirmStrategy.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const start = vi.fn(), navigate = vi.fn();
    const view = render(<GrowthStrategy onNavigate={navigate} onStart={start} />);
    fireEvent.click(await screen.findByRole('button', { name: '确认策略' }));
    mockState = { profile: { id: 'p-2' }, strategy: null };
    view.rerender(<GrowthStrategy onNavigate={navigate} onStart={start} />);
    await act(async () => resolve({ profile: { id: 'p-1' }, strategy: makeStrategy() }));
    expect(applyMock).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});


it('策略首次读取失败有反馈和重试，不显示空白页面',async()=>{
 setupGravityMock({strategy:{stale:false,reasons:[]}});mockState=null;mockError='策略连接中断';
 render(<GrowthStrategy onNavigate={vi.fn()}/>);expect(screen.getByText('策略连接中断')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'重试'}));expect(refreshMock).toHaveBeenCalled();mockError=null;cleanup();
});
it('已建档但没有策略时，提供生成入口并保留草稿',async()=>{
 mockState={profile:{id:'p',kind:'product'},strategy:null,diagnosis:null};mockError=null;
 const start=vi.fn(),navigate=vi.fn();render(<GrowthStrategy onNavigate={navigate} onStart={start}/>);
 fireEvent.click(await screen.findByRole('button',{name:'生成推广方向'}));
 expect(start).toHaveBeenCalledWith(expect.stringContaining('保留已有作品草稿'));
 expect(start).toHaveBeenCalledWith(expect.stringContaining('交给我核对确认'));
 expect(authorizedChatTools(start.mock.calls[0][0]).has('draft_product_strategy')).toBe(true);
 expect(authorizedChatTools(start.mock.calls[0][0]).has('generate_content')).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'返回原对话'}));expect(navigate).toHaveBeenCalledWith('chat');
 cleanup();
});
it('查看策略先展示展开的实际策略，空计划默认收起且排在详情后',async()=>{
 mockState={profile:{id:'p',kind:'product'},strategy:{...makeStrategy(),confirmedAt:undefined},diagnosis:null};mockError=null;
 const {container}=render(<GrowthStrategy onNavigate={vi.fn()}/>);
 const details=container.querySelector('.gravity-strategy-details')!;
 const plan=container.querySelector('.gravity-strategy-plan-section')!;
 expect(details).toHaveAttribute('open');
 expect(details.compareDocumentPosition(plan)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(screen.getByRole('button',{name:/展开计划/})).toHaveAttribute('aria-expanded','false');
 expect(screen.getByRole('button',{name:'确认策略'})).toBeVisible();
 cleanup();
});

it('确认成功后沿用当前会话整理卡片，不额外授权策略或计划写入', async () => {
 const { STRATEGY_CONFIRMED_CONTINUATION } = await import('@gravity/core');
 mockState={profile:{id:'p-1'},strategy:{...makeStrategy(),confirmedAt:undefined}};
 const m=setupGravityMock({strategy:{stale:false,reasons:[]}});
 m.workbenchConfirmStrategy.mockResolvedValue({profile:{id:'p-1'},strategy:makeStrategy()});
 const start=vi.fn(),navigate=vi.fn();render(<GrowthStrategy onNavigate={navigate} onStart={start} sessionId="same-session"/>);
 fireEvent.click(await screen.findByRole('button',{name:'确认策略'}));
 await waitFor(()=>expect(start).toHaveBeenCalledExactlyOnceWith(STRATEGY_CONFIRMED_CONTINUATION));
 expect(navigate).toHaveBeenCalledWith('chat');
 expect([...authorizedChatTools(STRATEGY_CONFIRMED_CONTINUATION)].filter(name=>!['read_growth_context','read_metrics','read_help','prepare_content_handoff','fetch_product_page'].includes(name))).toEqual([]);
 cleanup();
});
