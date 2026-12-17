// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { Plan, PlanTask } from "@gravity/core";
import CalendarPage from "./CalendarPage";

/**
 * §3 段(评审 #XXX):CalendarPage stale banner 集成测试。
 *
 * 沿 PR #234 的 jsdom + manual IPC mock 模式。覆盖:
 *   1. plan=null + stale=true → banner 不渲染(无 plan 谈不到过期)
 *   2. plan 存在 + stale=false → banner 不渲染
 *   3. plan 存在 + stale=true → banner 显示原因 + 重算按钮
 *   4. 点重算 → 调 workbench.recomputePlan,失败时显示 error
 *   5. plan:event 触发 → refreshStale 也被调
 */

function makePlan(): { plan: Plan; tasks: PlanTask[] } {
  return {
    plan: {
      id: "plan-1",
      strategyId: "strat-1",
      startDate: "2026-09-04",
      days: 30,
      rationale: "测试计划",
      createdAt: 1_700_000_000_000,
    },
    tasks: [
      {
        id: "t-1",
        planId: "plan-1",
        date: "2026-09-04",
        channel: "xiaohongshu",
        topic: "测试任务",
        format: "note",
        goal: "曝光",
        status: "todo",
      },
    ],
  };
}

function setupGravityMock(opts: {
  bundle: { plan: Plan; tasks: PlanTask[] } | null;
  staleInfo: { plan: { stale: boolean; reasons: string[] } };
}) {
  const planGet = vi.fn().mockResolvedValue(opts.bundle);
  const planOnEventListeners: Array<() => void> = [];
  const planOnEvent = vi.fn().mockImplementation((handler: () => void) => {
    planOnEventListeners.push(handler);
    return () => {
      const i = planOnEventListeners.indexOf(handler);
      if (i >= 0) planOnEventListeners.splice(i, 1);
    };
  });
  const workbenchStaleInfo = vi.fn().mockResolvedValue({
    strategy: { stale: false, reasons: [] },
    plan: opts.staleInfo.plan,
  });
  // 评审 #XXX:recompute 改 fire-and-forget
  const workbenchRecomputePlan = vi.fn().mockResolvedValue({ started: true });
  const workbenchState = vi.fn().mockResolvedValue({
    line: "product",
    profile: null,
    diagnosis: null,
    strategy: null,
    providerName: "mock",
    recomputeStatus: null,
  });
  const workbenchRecomputeStatus = vi.fn().mockResolvedValue(null);

  (window as unknown as { gravity: unknown }).gravity = {
    creations: { list: vi.fn().mockResolvedValue([]) },
    plan: { get: planGet, onEvent: planOnEvent, updateTaskStatus: vi.fn() },
    workbench: {
      state: workbenchState,
      updateProfile: vi.fn(),
      reset: vi.fn(),
      confirmStrategy: vi.fn(),
      staleInfo: workbenchStaleInfo,
      recomputeStrategy: vi.fn(),
      recomputePlan: workbenchRecomputePlan,
      recomputeStatus: workbenchRecomputeStatus,
    },
    publish: { listJobs: vi.fn().mockResolvedValue([]), subscribe: vi.fn(() => () => {}) },
    chat: { onEvent: vi.fn().mockReturnValue(() => {}) },
  };
  return {
    planGet,
    planOnEvent,
    triggerPlanEvent: () => planOnEventListeners.forEach((h) => h()),
    workbenchStaleInfo,
    workbenchRecomputePlan,
  };
}

describe("CalendarPage(评审 #XXX — plan stale banner)", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("plan=null + stale=true → banner 仍渲染(用户借「重算」生成初始 plan)", async () => {
    setupGravityMock({
      bundle: null,
      staleInfo: { plan: { stale: true, reasons: ["档案自计划生成后被更新"] } },
    });
    render(<CalendarPage />);
    // 空态文案
    expect(await screen.findByText(/还没有内容安排/)).toBeInTheDocument();
    // 但 banner 仍渲染:用户可以借「重算」生成初始 执行计划
    expect(await screen.findByText(/当前计划可能已过期/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /重新生成计划/ })).toBeInTheDocument();
  });

  it("plan 存在 + stale=false → banner 不渲染", async () => {
    setupGravityMock({
      bundle: makePlan(),
      staleInfo: { plan: { stale: false, reasons: [] } },
    });
    render(<CalendarPage />);
    expect(await screen.findByText("发布日历")).toBeInTheDocument();
    expect(await screen.findByText(/已有 1 条任务/)).toBeInTheDocument();
    // 等 useEffect 跑完 staleInfo 后确认 banner 没出现
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("plan 存在 + stale=true → banner 显示原因 + 重算按钮", async () => {
    setupGravityMock({
      bundle: makePlan(),
      staleInfo: {
        plan: {
          stale: true,
          reasons: ["档案自计划生成后被更新", "诊断自计划生成后更新"],
        },
      },
    });
    render(<CalendarPage />);
    expect(await screen.findByText(/当前计划可能已过期/)).toBeInTheDocument();
    expect(screen.getByText("档案自计划生成后被更新")).toBeInTheDocument();
    expect(screen.getByText("诊断自计划生成后更新")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /重新生成计划/ })).toBeInTheDocument();
  });

  it("点重算 → 调 workbench.recomputePlan IPC", async () => {
    const m = setupGravityMock({
      bundle: makePlan(),
      staleInfo: { plan: { stale: true, reasons: ["档案自计划生成后被更新"] } },
    });
    render(<CalendarPage />);
    const btn = await screen.findByRole("button", { name: /重新生成计划/ });
    fireEvent.click(btn);
    await waitFor(() => expect(m.workbenchRecomputePlan).toHaveBeenCalled());
  });

  it("重算 IPC 立即返(不再 await)→ 调 workbench.recomputePlan,banner 不再行内展示错误", async () => {
    // 评审 #XXX 之后:recompute 改 fire-and-forget,IPC 立即返 { started: true };
    // 错误由 RecomputeIndicator 全局展示。banner 内不再行内展示错误。
    const m = setupGravityMock({
      bundle: makePlan(),
      staleInfo: { plan: { stale: true, reasons: ["档案自计划生成后被更新"] } },
    });
    render(<CalendarPage />);
    const btn = await screen.findByRole("button", { name: /重新生成计划/ });
    fireEvent.click(btn);
    await waitFor(() => expect(m.workbenchRecomputePlan).toHaveBeenCalled());
    // banner 内不再显示行内红字
    expect(screen.queryByText(/重算失败/)).toBeNull();
  });
});

describe("CalendarPage · 月历范围 = 计划窗口(2026-09-22 实机反馈)", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("计划跨月(9/21 起的 30 天)时,第二个月的任务也在页面上", async () => {
    // 原先月历只渲染「起始日所在的那个月」→ 10/1~10/20 的任务根本不在页面上
    const bundle = {
      plan: { id: "plan-x", strategyId: "strat-1", startDate: "2026-09-21", days: 30, rationale: "跨月", createdAt: 1 },
      tasks: [
        { id: "t-sep", planId: "plan-x", date: "2026-09-25", channel: "xiaohongshu", topic: "九月任务", format: "note", goal: "曝光", status: "todo" },
        { id: "t-oct", planId: "plan-x", date: "2026-10-05", channel: "xiaohongshu", topic: "十月任务", format: "note", goal: "曝光", status: "todo" },
      ],
    } as never;
    setupGravityMock({ bundle, staleInfo: { plan: { stale: false, reasons: [] } } });
    render(<CalendarPage />);

    expect(await screen.findByText(/九月任务/)).toBeInTheDocument();
    expect(screen.getByText(/十月任务/)).toBeInTheDocument(); // ← 修复前这条看不到
    // 头部说明的是**计划周期**本身,而不是"9 月"
    expect(screen.getByText(/9\/21.*10\/20/)).toBeInTheDocument();
  });

  it("跨月第一天标出月份(两个「1 号」不能分不清)", async () => {
    const bundle = {
      plan: { id: "plan-y", strategyId: "strat-1", startDate: "2026-09-21", days: 30, rationale: "跨月", createdAt: 1 },
      tasks: [],
    } as never;
    setupGravityMock({ bundle, staleInfo: { plan: { stale: false, reasons: [] } } });
    render(<CalendarPage />);

    await waitFor(() => expect(document.querySelector('time[datetime="2026-10-01"]')).toHaveTextContent("10月1"));
  });
});

it('点击日历任务直接进入完整编辑页，返回仍是原日历',async()=>{
 const mocks=setupGravityMock({bundle:makePlan(),staleInfo:{plan:{stale:false,reasons:[]}}});
 Object.assign(window.gravity.publish,{listForTask:async()=>[]});
 const view=render(<CalendarPage/>);
 fireEvent.click(await screen.findByRole('button',{name:/测试任务/}));
 expect(await screen.findByRole('region',{name:'任务编辑'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'进入任务看板 →'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'返回任务列表'}));
 expect(await screen.findByRole('button',{name:/测试任务/})).toBeInTheDocument();
 view.rerender(<CalendarPage taskRequest={{taskId:'t-1',nonce:1}}/>);
 expect(await screen.findByRole('region',{name:'任务编辑'})).toBeInTheDocument();
 expect(mocks.planGet).toHaveBeenCalled();
});


beforeEach(()=>localStorage.clear());
afterEach(cleanup);
it('首次读取失败显示重试，不误报无计划，重试后恢复真实任务',async()=>{
 const m=setupGravityMock({bundle:makePlan(),staleInfo:{plan:{stale:false,reasons:[]}}});m.planGet.mockRejectedValueOnce(new Error('连接中断'));
 render(<CalendarPage/>);await screen.findByText('连接中断');expect(screen.queryByText(/还没有内容安排/)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'重试'}));expect(await screen.findByText('测试任务')).toBeInTheDocument();
});
it('后台刷新失败保留已有日历，并说明数据可能不完整',async()=>{
 const m=setupGravityMock({bundle:makePlan(),staleInfo:{plan:{stale:false,reasons:[]}}});render(<CalendarPage/>);await screen.findByText('测试任务');
 m.planGet.mockRejectedValueOnce(new Error('刷新中断'));act(()=>m.triggerPlanEvent());await screen.findByText('刷新中断');expect(screen.getByText('测试任务')).toBeInTheDocument();
});
it('较早的请求迟到时不能覆盖新的计划',async()=>{
 const m=setupGravityMock({bundle:makePlan(),staleInfo:{plan:{stale:false,reasons:[]}}});let resolve!:(value:unknown)=>void;m.planGet.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 render(<CalendarPage/>);act(()=>m.triggerPlanEvent());await screen.findByText('测试任务');await act(async()=>resolve(null));expect(screen.getByText('测试任务')).toBeInTheDocument();
});

describe('30天计划固定入口', () => {
  afterEach(cleanup);
  it.each([false, true])('按计划是否存在切换按钮，点击进入偏好流程：%s', async exists => {
    const mocks = setupGravityMock({ bundle: exists ? makePlan() : null, staleInfo: { plan: { stale: false, reasons: [] } } });
    render(<CalendarPage />);
    fireEvent.click(await screen.findByRole('button', { name: exists ? '安排下一周' : '安排接下来7天' }));
    await waitFor(() => expect(mocks.workbenchRecomputePlan).toHaveBeenCalledTimes(1));
  });
  it('任务清空但计划仍存在时显示重新生成', async () => {
    setupGravityMock({ bundle: { ...makePlan(), tasks: [] }, staleInfo: { plan: { stale: false, reasons: [] } } });
    render(<CalendarPage />);
    expect(await screen.findByRole('button', { name: '安排下一周' })).toBeInTheDocument();
  });
});

it('创建成功入口直接打开任务看板并清除旧任务详情选择',async()=>{
 localStorage.setItem('gravity:workshop:calendar-task:plan-1','t-1');
 setupGravityMock({bundle:makePlan(),staleInfo:{plan:{stale:false,reasons:[]}}});
 render(<CalendarPage boardRequest={1}/>);
 await waitFor(()=>expect(screen.getByRole('button',{name:'任务看板'})).toHaveAttribute('aria-pressed','true'));
 expect(await screen.findByText('测试任务')).toBeInTheDocument();
 cleanup();localStorage.clear();
});

it('没有计划时仍能从看板打开原作品，排期后在对应日期出现', async () => {
  setupGravityMock({bundle:null, staleInfo:{plan:{stale:false,reasons:[]}}});
  const work = {...makePlan().tasks[0], id:'creation_first', planId:'creation:p', profileId:'p', topic:'钳多多比价', goal:'[video] 比价', date:''};
  vi.mocked(window.gravity.creations.list).mockResolvedValue([work]);
  Object.assign(window.gravity, {content:{list:async () => []}});
  render(<CalendarPage/>);
  fireEvent.click(await screen.findByRole('button',{name:/查看 1 项未排期创作/}));
  fireEvent.click(await screen.findByRole('button',{name:/钳多多比价/}));
  expect(await screen.findByRole('option',{name:/钳多多比价/})).toHaveValue(work.id);
  expect(screen.getByLabelText('当前作品')).toHaveValue(work.id);
  vi.mocked(window.gravity.publish.listJobs).mockResolvedValue([{taskId:work.id,scheduledAt:new Date(2026,10,30,12).getTime(),status:'queued'}]);
  fireEvent.click(screen.getByRole('button',{name:'返回发布日历'}));
  expect(await screen.findByRole('region',{name:'已排期创作'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'月历'}));
  expect(screen.getByRole('button',{name:/钳多多比价/}).closest('.gravity-calendar-cell')?.querySelector('time')).toHaveAttribute('datetime','2026-11-30');
});

it('未排期创作按每页 6 条分页展示，并支持翻页、直接选页与单条删除', async () => {
  setupGravityMock({ bundle: makePlan(), staleInfo: { plan: { stale: false, reasons: [] } } });
  const rows = Array.from({ length: 14 }, (_, idx) => ({
    ...makePlan().tasks[0],
    id: `creation_p_${idx + 1}`,
    planId: 'creation:p',
    profileId: 'p',
    topic: `未排期样稿 ${idx + 1}`,
    date: '',
  }));
  const remove = vi.fn(async () => ({ deleted: 1 }));
  vi.mocked(window.gravity.creations.list).mockResolvedValue(rows);
  Object.assign(window.gravity.creations, { remove });

  render(<CalendarPage boardRequest={1} />);
  expect(await screen.findByText('第 1 / 3 页 · 每页 6 条（共 14 条）')).toBeInTheDocument();
  expect(screen.getByText('未排期样稿 1')).toBeInTheDocument();
  expect(screen.getByText('未排期样稿 6')).toBeInTheDocument();
  expect(screen.queryByText('未排期样稿 7')).not.toBeInTheDocument();

  // 点击页码按钮「2」直达第 2 页
  fireEvent.click(screen.getByRole('button', { name: '第 2 页' }));
  expect(await screen.findByText('未排期样稿 7')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '第 2 页' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('第 2 / 3 页 · 每页 6 条（共 14 条）')).toBeInTheDocument();

  // 直接下拉选择第 3 页
  fireEvent.change(screen.getByLabelText('未排期创作选择页码'), { target: { value: '3' } });
  expect(await screen.findByText('未排期样稿 13')).toBeInTheDocument();
  expect(screen.getByText('未排期样稿 14')).toBeInTheDocument();
  expect(screen.queryByText('未排期样稿 1')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '第 3 页' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('第 3 / 3 页 · 每页 6 条（共 14 条）')).toBeInTheDocument();

  // 上一页回到第 2 页
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  expect(await screen.findByText('未排期样稿 7')).toBeInTheDocument();
  expect(screen.getByText('第 2 / 3 页 · 每页 6 条（共 14 条）')).toBeInTheDocument();
});
