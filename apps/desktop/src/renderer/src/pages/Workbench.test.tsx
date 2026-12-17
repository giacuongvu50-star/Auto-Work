// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Workbench from "./WorkbenchConversation";
import { ChatProvider } from "@/components/chat/ChatProvider";
import { ViewContextProvider } from "@/components/chat/ViewContextProvider";
import { WorkbenchStateProvider } from "@/components/workbench/useWorkbenchState";

/**
 * §3 M2 段(Plan F Phase 3 PR3):Workbench mount 测试。
 *
 * 沿 CommentsCenter / ContentWorkshop / AssetLibrary test 模式。
 * Workbench 较复杂:依赖三个 Provider —— WorkbenchStateProvider(工作台状态)、
 * ChatProvider(对话状态,docs/43 P1 从本页搬出去的)、ViewContextProvider(就地对话的
 * 视图上下文,P2;ChatProvider 发消息那一刻要读它)。三个 hook 在 Provider 外都会同步抛,
 * 所以 test 必须层层 wrap,顺序与 App.tsx 一致。
 *
 * 设计:
 * - WorkbenchStateProvider 内部 useEffect 调 window.gravity.workbench.state() 拉 state
 * - ChatProvider 内部 useEffect 拉 chat.history() → 顺带 chat.listSessions()
 * - 测试 3 case 覆盖 mount + 新建会话 + 守卫(下拉展开/选 session 留后续 PR)
 */

function setupGravityMock() {
  // 默认 mock 防 mount 时 unhandled rejection(chat.history 解构 sessionId)
  const chatListSessions = vi.fn().mockResolvedValue([]);
  const chatHistory = vi.fn().mockResolvedValue({ sessionId: null, messages: [] });
  const chatNewSession = vi.fn().mockResolvedValue({ sessionId: "sess-new", title: "新会话" });
  const chatSend = vi.fn();
  const chatCancel = vi.fn();
  const chatOnEvent = vi.fn().mockReturnValue(() => {});  // 返 noop unsubscribe
  const chatOnFollowup = vi.fn().mockReturnValue(() => {});
  // workbench.state() 默认 mock line="product" + profile,让 Workbench 走 ChatPanel 分支
  // (line=null 走 Onboarding 分支,DOM 不渲染 ChatPanel button)
  const workbenchState = vi.fn().mockResolvedValue({
    line: "product",
    profile: { id: "p-1", kind: "product" },
    diagnosis: null, strategy: null, plan: null, providerName: "mock",
  });

  (window as unknown as { gravity: unknown }).gravity = {
    chat: {
      autoArchive: vi.fn().mockResolvedValue({ count: 0 }),
      listSessions: chatListSessions,
      history: chatHistory,
      newSession: chatNewSession,
      send: chatSend,
      cancel: chatCancel,
      onEvent: chatOnEvent,
      onFollowup: chatOnFollowup,
    },
    // #239 起 Provider 会并行拉 recomputeStatus(全局重算进度),缺了整个 state 拉不到
    workbench: { guide: vi.fn().mockResolvedValue({profileId:"p-1",stage:"profile",title:"先聊清楚你的起点",why:"了解实际情况",question:"你的产品想帮谁解决什么麻烦？",how:"直接回答即可",actions:[]}), state: workbenchState, recomputeStatus: vi.fn().mockResolvedValue(null) },
  };
  return {
    chatListSessions, chatHistory, chatNewSession, chatSend, chatCancel,
    chatOnEvent, chatOnFollowup, workbenchState,
  };
}

describe("Workbench mount(评审 §3 M2 段)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("mount + WorkbenchStateProvider wrap 不抛错,workbench.state / chat.listSessions 都被调", async () => {
    const m = setupGravityMock();
    // 默认 mock:workbenchState line="product" → 走 ChatPanel 分支(非 Onboarding)
    render(
      <ViewContextProvider>
        <WorkbenchStateProvider>
          <ChatProvider>
            <Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} />
          </ChatProvider>
        </WorkbenchStateProvider>
      </ViewContextProvider>,
    );
    await screen.findByText('你的产品想帮谁解决什么麻烦？');
    // Provider useEffect 跑 → workbench.state() mock resolve → setState
    await waitFor(() => expect(m.workbenchState).toHaveBeenCalled());
    // Workbench useEffect 跑 → chat.listSessions mock resolve
    await waitFor(() => expect(m.chatListSessions).toHaveBeenCalled());
  });

  it("工作台状态读取失败时显示错误并可重试", async () => {
    const m = setupGravityMock();
    m.workbenchState.mockRejectedValueOnce(new Error("服务端暂时不可用"));
    render(
      <ViewContextProvider>
        <WorkbenchStateProvider>
          <ChatProvider>
            <Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} />
          </ChatProvider>
        </WorkbenchStateProvider>
      </ViewContextProvider>,
    );
    expect(await screen.findByText("服务端暂时不可用")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(m.workbenchState).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("服务端暂时不可用")).toBeNull());
  });

  it("重算进度读取失败不影响工作台主状态", async () => {
    const m = setupGravityMock();
    (window.gravity.workbench.recomputeStatus as ReturnType<typeof vi.fn>)
      .mockRejectedValue(new Error("进度不可用"));
    render(
      <ViewContextProvider>
        <WorkbenchStateProvider>
          <ChatProvider>
            <Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} />
          </ChatProvider>
        </WorkbenchStateProvider>
      </ViewContextProvider>,
    );
    await waitFor(() => expect(m.workbenchState).toHaveBeenCalled());
    expect(await screen.findByTitle("开启新对话(保留历史会话)")).toBeTruthy();
    expect(screen.queryByText("进度不可用")).toBeNull();
  });

  it("点「新建会话」button → 调 chat.newSession", async () => {
    const m = setupGravityMock();
    render(
      <ViewContextProvider>
        <WorkbenchStateProvider>
          <ChatProvider>
            <Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} />
          </ChatProvider>
        </WorkbenchStateProvider>
      </ViewContextProvider>,
    );
    await waitFor(() => expect(m.workbenchState).toHaveBeenCalled());
    await waitFor(() => expect(m.chatListSessions).toHaveBeenCalled());
    // ChatPanel button 是 icon-only,无文字 — 用唯一 title "开启新对话(保留历史会话)" 查
    const newBtn = screen.getByTitle("开启新对话(保留历史会话)");
    fireEvent.click(newBtn);
    await waitFor(() => expect(m.chatNewSession).toHaveBeenCalled());
  });

  it("无 WorkbenchStateProvider wrap → mount 抛守卫错", () => {
    // Workbench 函数体第 1 行就调 useWorkbenchState(),无 Provider 时同步 throw
    // 测这个守卫(reverse case 1 验证 wrap 不抛)
    setupGravityMock();
    expect(() =>
      render(<Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} />),
    ).toThrow(/必须在 WorkbenchStateProvider/);
  });

  it("无 ChatProvider wrap → 同样抛守卫错(对话状态已搬出本页)", () => {
    // 守卫存在的意义:没有它的话,漏 wrap 的调用方会拿到一个空会话、静默什么都不发
    setupGravityMock();
    expect(() =>
      render(
        <ViewContextProvider>
          <WorkbenchStateProvider>
            <Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} />
          </WorkbenchStateProvider>
        </ViewContextProvider>,
      ),
    ).toThrow(/必须在 ChatProvider/);
  });
});

function guidedView(onGuideNavigate=vi.fn()) {
 return render(<ViewContextProvider><WorkbenchStateProvider><ChatProvider><Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} onGuideNavigate={onGuideNavigate}/></ChatProvider></WorkbenchStateProvider></ViewContextProvider>);
}
it('工作台主动提问，回答入口绑定当前任务并收起重复问题',async()=>{
 const m=setupGravityMock();
 vi.mocked(window.gravity.workbench.guide).mockResolvedValue({profileId:'p-1',stage:'copy',taskId:'t',variantId:'v2',topic:'作品',title:'先聊这篇作品',why:'明确重点',question:'你希望读者记住哪一点？',how:'直接回答',actions:[{kind:'chat',label:'从这个问题开始',message:'请先问一个具体问题'}]});
 const runGuide=vi.fn().mockResolvedValue(undefined);guidedView(runGuide);expect(await screen.findByText('你希望读者记住哪一点？')).toBeInTheDocument();expect(m.chatSend).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'从这个问题开始'}));
 await waitFor(()=>expect(runGuide).toHaveBeenCalledWith({kind:'chat',label:'从这个问题开始',message:'请先问一个具体问题'},{
  chatPage:'chat',selection:{kind:'task',id:'t',variantId:'v2',label:'作品'},
 }));
 expect(screen.queryByText('你希望读者记住哪一点？')).not.toBeInTheDocument();
 cleanup();
});
it('引导跳转交给统一 dispatcher，组件不再自己搬上下文',async()=>{
 setupGravityMock();const action={kind:'navigate' as const,label:'核对当前作品',page:'calendar' as const,taskId:'guide-task',variantId:'guide-v',taskStage:'copy' as const};
 vi.mocked(window.gravity.workbench.guide).mockResolvedValue({profileId:'p-1',stage:'review',title:'准备核对',why:'核实内容',question:'内容准确吗？',how:'打开任务核对',actions:[action]});
 const navigate=vi.fn().mockResolvedValue(undefined);guidedView(navigate);const button=await screen.findByRole('button',{name:'核对当前作品'});
 fireEvent.click(button);await waitFor(()=>expect(navigate).toHaveBeenCalledWith(action));expect(localStorage.getItem('gravity:workshop:task-stage:guide-task')).toBeNull();
 cleanup();localStorage.clear();
});

it('已确认策略的下一步直接显示，点击后才开始第一篇引导', async () => {
 const m=setupGravityMock();
 vi.mocked(window.gravity.workbench.guide).mockResolvedValue({profileId:'p-1',stage:'plan',title:'先安排一篇',why:'策略已确认',question:'第一篇解决什么问题？',how:'继续讨论',actions:[{kind:'chat',label:'陪我确定第一篇',message:'请引导我确定第一篇作品。'}]});
 render(<ViewContextProvider><WorkbenchStateProvider><ChatProvider><Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()}/></ChatProvider></WorkbenchStateProvider></ViewContextProvider>);
 const next=await screen.findByRole('button',{name:'下一步：陪我确定第一篇'});
 expect(next.closest('details')).toBeNull();
 expect(m.chatSend).not.toHaveBeenCalled();
 fireEvent.click(next);
 await waitFor(()=>expect(m.chatSend).toHaveBeenCalled());
 expect(m.chatSend.mock.calls[0][0]).toBe('请引导我确定第一篇作品。');
 cleanup();
});

it('方向调整到达工作台就显示选项，选择后使用策略上下文',async()=>{
 const m=setupGravityMock();const close=vi.fn();
 render(<ViewContextProvider><WorkbenchStateProvider><ChatProvider><Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} directionDiscussion={{profileId:'p-1',nonce:1}} onClearDirectionDiscussion={close}/></ChatProvider></WorkbenchStateProvider></ViewContextProvider>);
 expect(await screen.findByRole('heading',{name:'你想调整哪部分？'})).toBeVisible();
 for(const label of ['一句话定位','目标人群','内容方向','发布渠道','发布节奏与投入','其他，或还没想清楚']) expect(screen.getByRole('button',{name:label})).toBeEnabled();
 expect(m.chatSend).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'内容方向'}));
 await waitFor(()=>expect(m.chatSend).toHaveBeenCalledWith(expect.stringContaining('「内容方向」'),[],{page:'strategy'}));
 expect(close).toHaveBeenCalledOnce();
 cleanup();
});
it('其他工作空间的方向调整请求不展示旧选项',async()=>{
 const m=setupGravityMock();
 render(<ViewContextProvider><WorkbenchStateProvider><ChatProvider><Workbench onOpenSettings={vi.fn()} onNavigate={vi.fn()} directionDiscussion={{profileId:'other',nonce:1}}/></ChatProvider></WorkbenchStateProvider></ViewContextProvider>);
 await screen.findByText('你的产品想帮谁解决什么麻烦？');
 expect(screen.queryByRole('heading',{name:'你想调整哪部分？'})).toBeNull();expect(m.chatSend).not.toHaveBeenCalled();
 cleanup();
});

it('右侧确认成功后只续聊一次，沿用当前会话', async () => {
 const m=setupGravityMock();
 const profile={id:'p-1',kind:'product',name:'产品',problem:'问题',targetUsers:'用户'};
 const strategy={id:'strategy',profileId:'p-1',kind:'product',positioning:'定位',personas:[],sellingPoints:[],topicDirections:[],channelPriority:[],goals30d:[],cadence:[]};
 const state={line:'product',profile,diagnosis:null,strategy,plan:null,providerName:'mock'};
 m.workbenchState.mockResolvedValue(state);
 m.chatHistory.mockResolvedValue({sessionId:'same-session',messages:[]});
 vi.mocked(window.gravity.workbench.guide).mockResolvedValue({profileId:'p-1',stage:'direction',title:'确认推广方向',why:'先核对',question:'方向合适吗？',how:'确认后继续',actions:[{kind:'review-strategy',strategyId:'strategy',label:'查看并确认方向'}]});
 let resolve!:(value:unknown)=>void;
 const confirm=vi.fn().mockImplementation(()=>new Promise(r=>{resolve=r;}));
 window.gravity.workbench.confirmStrategy=confirm;
 guidedView();
 const button=await screen.findByRole('button',{name:'确认'});
 fireEvent.click(button);fireEvent.click(button);
 expect(confirm).toHaveBeenCalledExactlyOnceWith('strategy');
 expect(m.chatSend).not.toHaveBeenCalled();
 await act(async()=>resolve({...state,strategy:{...strategy,confirmedAt:1}}));
 await waitFor(()=>expect(m.chatSend).toHaveBeenCalledOnce());
 expect(m.chatSend.mock.calls[0][0]).toContain('沿用当前对话的作品信息');
 expect(m.chatNewSession).not.toHaveBeenCalled();
 cleanup();
});

it('右侧确认失败显示错误并允许重试，不向对话发成功消息', async () => {
 const m=setupGravityMock();
 m.workbenchState.mockResolvedValue({line:'product',profile:{id:'p-1',kind:'product',name:'产品',problem:'问题',targetUsers:'用户'},strategy:{id:'strategy',profileId:'p-1',kind:'product',channelPriority:[],goals30d:[],cadence:[]},diagnosis:null,plan:null,providerName:'mock'});
 const confirm=vi.fn().mockRejectedValue(new Error('确认保存失败'));
 window.gravity.workbench.confirmStrategy=confirm;
 guidedView();
 fireEvent.click(await screen.findByRole('button',{name:'确认'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('确认保存失败');
 expect(m.chatSend).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'确认'})).toBeEnabled();
 cleanup();
});
