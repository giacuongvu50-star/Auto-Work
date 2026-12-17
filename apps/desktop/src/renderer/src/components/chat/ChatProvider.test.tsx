// @vitest-environment jsdom
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatProvider, useChat } from "./ChatProvider";
import { ViewContextProvider, useReportSelection } from "./ViewContextProvider";

/**
 * P1 的全部意义就在这一条:**两个视图,一份会话**(docs/43 §2.3)。
 *
 * 状态原先锁在 `pages/Workbench.tsx` 里,抽屉一来就会变成两份历史、两个 busy ——
 * 而那是用户一眼能看见的错。所以这里用两个消费者同时挂载,盯住它们看到的是同一份东西。
 */

let emit: (event: Record<string, unknown>) => void;
let send: ReturnType<typeof vi.fn>;
let off: ReturnType<typeof vi.fn>;

function mockChat(history: { sessionId: string | null; messages: { id: string; role: string; content: string }[] }) {
  send = vi.fn(async () => ({ accepted: true }));
  off = vi.fn();
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      chat: {
        history: vi.fn(async () => history),
        listSessions: vi.fn(async () => [{ id: "s1", title: "第一次对话", createdAt: 1 }]),
        send,
        cancel: vi.fn(async () => {}),
        newSession: vi.fn(async () => {}),
        deleteSession: vi.fn(async () => {}),
        switchSession: vi.fn(async () => {}),
        startLine: vi.fn(async () => ({ messages: [{ id: "m9", role: "assistant", content: "开场白" }] })),
        onEvent: (cb: (event: Record<string, unknown>) => void) => { emit = cb; return off; },
      },
    },
  });
}

/** 两个消费者:一个能发消息(像抽屉),一个只看(像对话页) */
function Sender() {
  const chat = useChat();
  return <button onClick={() => chat.send("第二段太硬,改口语点")}>发送</button>;
}
function Viewer({ tag }: { tag: string }) {
  const chat = useChat();
  return (
    <div data-testid={tag}>
      {chat.items.map((i) => `${i.kind}:${"content" in i ? i.content : i.label}`).join("|")}
      {`|busy=${chat.busy}|session=${chat.currentSessionId}|err=${chat.error ?? ""}`}
    </div>
  );
}

function view(tag: string): string {
  return screen.getByTestId(tag).textContent ?? "";
}

it("对话新建空间立即替换旧历史，继续接收同一轮流并保持 busy", async () => {
  mockChat({ sessionId: "old", messages: [{ id: "old", role: "assistant", content: "旧空间私有对话" }] });
  function Actions() {
    useReportSelection({ kind: "content", id: "old-content", label: "旧空间作品" });
    const chat = useChat();
    return <><Sender /><button onClick={chat.retry}>重试请求</button></>;
  }
  renderWith(<><Actions /><Viewer tag="workspace" /></>);
  await waitFor(() => expect(view("workspace")).toContain("旧空间私有对话"));
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  act(() => emit({ type: "workspace-started", sessionId: "new", messages: [
    { id: "opening", sessionId: "new", role: "assistant", content: "先聊日常的一件事", createdAt: 1 },
    { id: "request", sessionId: "new", role: "user", content: "帮我新建一个档案", createdAt: 2 },
  ] }));
  expect(view("workspace")).not.toContain("旧空间私有对话");
  expect(view("workspace")).toContain("session=new");
  expect(view("workspace")).toContain("busy=true");
  act(() => emit({ type: "done", content: "最近主要在做什么？" }));
  expect(view("workspace")).toContain("最近主要在做什么？");
  expect(view("workspace")).toContain("busy=false");
  fireEvent.click(screen.getByRole("button", { name: "重试请求" }));
  expect(send.mock.calls.at(-1)![2]).toEqual({ page: "review" });
});

/** 两个 Provider 的嵌套顺序与 App.tsx 一致:ViewContext 在外(发消息那一刻要读它) */
function renderWith(children: React.ReactNode, page = "review") {
  return render(
    <ViewContextProvider initialPage={page}>
      <ChatProvider>{children}</ChatProvider>
    </ViewContextProvider>,
  );
}

beforeEach(() => {
  mockChat({ sessionId: "s1", messages: [{ id: "m1", role: "user", content: "历史第一句" }] });
});
afterEach(cleanup);

describe("ChatProvider:两个视图共用一份会话", () => {
  it("历史只拉一次,两个消费者看到同一份", async () => {
    renderWith(<><Viewer tag="a" /><Viewer tag="b" /></>);
    await waitFor(() => expect(view("a")).toContain("user:历史第一句"));
    expect(view("b")).toContain("user:历史第一句");
    expect(view("a")).toContain("session=s1");
    expect(window.gravity.chat.history).toHaveBeenCalledTimes(1);
  });

  it("在一个视图里发,另一个视图立刻看到(含 busy)", async () => {
    renderWith(<><Sender /><Viewer tag="a" /><Viewer tag="b" /></>);
    await waitFor(() => expect(view("b")).toContain("历史第一句"));
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(view("b")).toContain("user:第二段太硬,改口语点"));
    expect(view("a")).toContain("busy=true");
    expect(view("b")).toContain("busy=true");
    // 第三个参数是视图上下文(docs/43 §2.2),这条只关心前两个
    expect(send.mock.calls[0].slice(0, 2)).toEqual(["第二段太硬,改口语点", []]);
  });

  it("流式事件落到同一份状态:done 之后两边都结束 busy 并拿到回复", async () => {
    renderWith(<><Sender /><Viewer tag="a" /><Viewer tag="b" /></>);
    await waitFor(() => expect(view("a")).toContain("历史第一句"));
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(view("a")).toContain("busy=true"));
    act(() => emit({ type: "done", content: "改好了", usage: { prompt: 1, completion: 2, total: 3 } }));
    await waitFor(() => expect(view("a")).toContain("assistant:改好了"));
    expect(view("b")).toContain("assistant:改好了");
    expect(view("b")).toContain("busy=false");
  });

  /** 错误横幅也必须是一份的 —— 两边各一份的话,用户在抽屉里看不到对话页已经失败了 */
  it("error 事件两边同时可见,重发时清掉", async () => {
    renderWith(<><Sender /><Viewer tag="a" /><Viewer tag="b" /></>);
    await waitFor(() => expect(view("a")).toContain("历史第一句"));
    act(() => emit({ type: "error", message: "生成超时" }));
    await waitFor(() => expect(view("a")).toContain("err=生成超时"));
    expect(view("b")).toContain("err=生成超时");
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(view("b")).toContain("err="));
    expect(view("b")).not.toContain("err=生成超时");
  });

  it("卸载时退订事件(否则第二次挂载会收到双份)", async () => {
    const { unmount } = renderWith(<><Viewer tag="a" /></>);
    await waitFor(() => expect(view("a")).toContain("历史第一句"));
    unmount();
    expect(off).toHaveBeenCalled();
  });


  /**
   * docs/43 §2.2 的核心:这句话说的是**哪一个东西**。
   * 上下文要同时出现在两处 —— 发给主进程的那一次调用(它负责落库 + 拼进提示词),
   * 以及乐观渲染的那条消息(用户当场就该看见徽章)。
   */
  it("发消息带上当前视图上下文:页面 + 选中对象", async () => {
    function Reporter() {
      useReportSelection({ kind: "content", id: "c-1", label: "【小红书】三个坑" });
      return null;
    }
    renderWith(<><Reporter /><Sender /><Viewer tag="a" /></>);
    await waitFor(() => expect(view("a")).toContain("历史第一句"));
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][2]).toEqual({
      page: "review",
      selection: { kind: "content", id: "c-1", label: "【小红书】三个坑" },
    });
  });

  it("没有选中对象时只带页面(那也是有用的:在哪问,意思不同)", async () => {
    renderWith(<><Sender /><Viewer tag="a" /></>, "data");
    await waitFor(() => expect(view("a")).toContain("历史第一句"));
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][2]).toEqual({ page: "data" });
  });

  it("在 Provider 外面用会当场报错,而不是静默拿到空会话", () => {
    // React 会把渲染期抛的错打到 console.error,测试里不需要这段噪音
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(<ViewContextProvider><Viewer tag="a" /></ViewContextProvider>),
    ).toThrow("useChat 必须在 ChatProvider 内使用");
    quiet.mockRestore();
  });
});

describe('切档案后的对话边界', () => {
  it('切档通知立即清除旧对话，再读取新档案的空会话，两个视图同步', async () => {
    renderWith(<><Viewer tag="a" /><Viewer tag="b" /></>);
    await waitFor(() => expect(view('a')).toContain('历史第一句'));
    vi.mocked(window.gravity.chat.history).mockResolvedValue({ sessionId: 'profile-b-new', messages: [] });
    vi.mocked(window.gravity.chat.listSessions).mockResolvedValue([{ id: 'profile-b-new', title: '新建对话', createdAt: 2 }]);
    act(() => emit({ type: 'state-changed', chatReset: true }));
    expect(view('a')).not.toContain('历史第一句');
    expect(view('b')).not.toContain('历史第一句');
    await waitFor(() => expect(view('a')).toContain('session=profile-b-new'));
    expect(view('b')).toContain('session=profile-b-new');
    // 保留旧会话，切档事件只同步主进程已经创建好的新会话，不再重复创建。
    expect(window.gravity.chat.deleteSession).not.toHaveBeenCalled();
    expect(window.gravity.chat.newSession).not.toHaveBeenCalled();
  });
  it('普通档案字段或工具更新不会清掉当前对话', async () => {
    renderWith(<Viewer tag="a" />);
    await waitFor(() => expect(view('a')).toContain('历史第一句'));
    act(() => emit({ type: 'state-changed' }));
    expect(view('a')).toContain('历史第一句');
    expect(window.gravity.chat.history).toHaveBeenCalledTimes(1);
  });
  it('旧档案迟到的历史响应不能覆盖新档案会话', async () => {
    let resolveOld!: (value: { sessionId: string; messages: { id: string; role: 'user'; content: string }[] }) => void;
    vi.mocked(window.gravity.chat.history).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    renderWith(<Viewer tag="a" />);
    await waitFor(() => expect(window.gravity.chat.history).toHaveBeenCalledTimes(1));
    vi.mocked(window.gravity.chat.history).mockResolvedValue({ sessionId: 'profile-b-new', messages: [] });
    act(() => emit({ type: 'state-changed', chatReset: true }));
    await waitFor(() => expect(view('a')).toContain('session=profile-b-new'));
    await act(async () => resolveOld({ sessionId: 'old', messages: [{ id: 'old-message', role: 'user', content: '旧档案迟到的消息' }] }));
    expect(view('a')).toContain('session=profile-b-new');
    expect(view('a')).not.toContain('旧档案迟到的消息');
  });
  it('切档后不能用重试重新发送上一档案的问题', async () => {
    function Retry() { const chat = useChat(); return <button onClick={chat.retry}>重试</button>; }
    renderWith(<><Sender /><Retry /><Viewer tag="a" /></>);
    await waitFor(() => expect(view('a')).toContain('历史第一句'));
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    vi.mocked(window.gravity.chat.history).mockResolvedValue({ sessionId: 'profile-b-new', messages: [] });
    act(() => emit({ type: 'state-changed', chatReset: true }));
    await waitFor(() => expect(view('a')).toContain('session=profile-b-new'));
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(view('a')).toContain('busy=false');
  });
});

describe("历史读取失败可见", () => {
  function HistoryViewer() {
    const chat = useChat();
    return <><div data-testid="history-status">{chat.sessionsError ?? ""}|{chat.sessions.length}</div>
      <button onClick={() => void chat.loadSessions()}>重新读取历史</button>
      <button onClick={() => void chat.switchSession("old")}>切旧会话</button><Viewer tag="view" /></>;
  }
  it("读取失败有提示,重试后恢复列表", async () => {
    vi.mocked(window.gravity.chat.listSessions).mockRejectedValueOnce(new Error("HTTP 405"));
    renderWith(<HistoryViewer />);
    await waitFor(() => expect(screen.getByTestId("history-status").textContent).toContain("HTTP 405"));
    fireEvent.click(screen.getByText("重新读取历史"));
    await waitFor(() => expect(screen.getByTestId("history-status").textContent).toBe("|1"));
  });
  it("切换失败保留当前对话并显示原因", async () => {
    vi.mocked(window.gravity.chat.switchSession).mockRejectedValue(new Error("HTTP 404"));
    renderWith(<HistoryViewer />);
    await waitFor(() => expect(view("view")).toContain("历史第一句"));
    fireEvent.click(screen.getByText("切旧会话"));
    await waitFor(() => expect(view("view")).toContain("切换历史对话失败"));
    expect(view("view")).toContain("历史第一句");
    expect(view("view")).toContain("session=s1");
  });
});

it('历史行动卡恢复结构化引用，刷新后仍可继续',async()=>{
 const payload={schema:'gravity.content-handoff.v1',profileId:'p',draft:{date:'2026-10-16',channel:'xiaohongshu',format:'note',topic:'主题',goal:'收藏',title:'标题',body:'正文',mediaKind:'images'}};
 vi.mocked(window.gravity.chat.history).mockResolvedValue({sessionId:'s1',messages:[{id:'proposal',sessionId:'s1',role:'tool',toolName:'prepare_content_handoff',createdAt:1,content:JSON.stringify(payload)}]});
 function Inspector(){const chat=useChat();return <div data-testid="proposal">{JSON.stringify(chat.items)}</div>;}
 renderWith(<Inspector/>);
 await waitFor(()=>expect(screen.getByTestId('proposal').textContent).toContain('作品已整理'));
 const item=JSON.parse(screen.getByTestId('proposal').textContent!)[0];
 expect(item.name).toBe('prepare_content_handoff');expect(JSON.parse(item.result)).toMatchObject({messageId:'proposal',sessionId:'s1',draft:{title:'标题'}});
});

it('历史小红书视频卡片恢复真实形式，原始记录不变',async()=>{
 const content=JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft:{date:'2026-10-28',channel:'xiaohongshu',format:'note',topic:'主题',goal:'分享',title:'原题',body:'原视频脚本',mediaKind:'video'}});
 vi.mocked(window.gravity.chat.history).mockResolvedValue({sessionId:'s1',messages:[{id:'proposal',sessionId:'s1',role:'tool',toolName:'prepare_content_handoff',createdAt:1,content}]});
 function Inspector(){const chat=useChat();return <div data-testid="invalid-proposal">{JSON.stringify(chat.items)}</div>;}
 renderWith(<Inspector/>);
 await waitFor(()=>expect(screen.getByTestId('invalid-proposal').textContent).toContain('作品已整理'));
 const item=JSON.parse(screen.getByTestId('invalid-proposal').textContent!)[0];
 expect(item.ok).toBe(true);expect(JSON.parse(item.result).draft).toMatchObject({format:'video_script',mediaKind:'video',body:'原视频脚本'});
 expect(item.label).not.toContain('gravity.content-handoff.v1');
 expect((await window.gravity.chat.history()).messages[0].content).toBe(content);
});


it("引导任务的重试和重新生成沿用原任务上下文", async()=>{
 const context={page:'chat',selection:{kind:'task' as const,id:'guided-task',label:'当前作品'}};
 function GuidedSender(){const chat=useChat();return <><button onClick={()=>chat.send('我的回答',[],context)}>引导回答</button><button onClick={chat.retry}>重试引导</button><button onClick={chat.regenerate}>重生成引导</button></>;}
 renderWith(<GuidedSender/>, 'calendar');
 await waitFor(()=>expect(window.gravity.chat.history).toHaveBeenCalled());
 fireEvent.click(screen.getByText('引导回答'));
 fireEvent.click(screen.getByText('重试引导'));
 fireEvent.click(screen.getByText('重生成引导'));
 expect(send).toHaveBeenCalledTimes(3);
 for(const call of send.mock.calls)expect(call[2]).toEqual(context);
});

it('切换历史会话后重试不会发送上一会话的问题',async()=>{
 function Controls(){const chat=useChat();return <><button onClick={()=>chat.send('旧会话问题')}>旧问题</button><button onClick={()=>void chat.switchSession('s2')}>切换会话</button><button onClick={chat.retry}>重试当前</button></>;}
 renderWith(<><Controls/><Viewer tag="a"/></>);await waitFor(()=>expect(view('a')).toContain('session=s1'));
 fireEvent.click(screen.getByText('旧问题'));act(()=>emit({type:'error',message:'网络失败'}));act(()=>emit({type:'done'}));
 await waitFor(()=>expect(view('a')).toContain('busy=false'));
 vi.mocked(window.gravity.chat.history).mockResolvedValue({sessionId:'s2',messages:[]});
 fireEvent.click(screen.getByText('切换会话'));await waitFor(()=>expect(view('a')).toContain('session=s2'));
 fireEvent.click(screen.getByText('重试当前'));expect(send).toHaveBeenCalledTimes(1);
});
it('起步选择同步新会话标识并清除旧错误',async()=>{
 vi.mocked(window.gravity.chat.startLine).mockResolvedValue({sessionId:'start-session',messages:[{id:'welcome',role:'assistant',content:'先聊一个问题'}]} as never);
 function Start(){const chat=useChat();return <button onClick={()=>void chat.startLine('personal')}>开始起号</button>;}
 renderWith(<><Start/><Viewer tag="a"/></>);await waitFor(()=>expect(view('a')).toContain('session=s1'));
 act(()=>emit({type:'error',message:'旧错误'}));fireEvent.click(screen.getByText('开始起号'));
 await waitFor(()=>expect(view('a')).toContain('session=start-session'));expect(view('a')).toContain('先聊一个问题');expect(view('a')).not.toContain('旧错误');expect(window.gravity.chat.listSessions).toHaveBeenCalled();
});
it('新建会话失败提供反馈且保留当前历史',async()=>{
 vi.mocked(window.gravity.chat.newSession).mockRejectedValue(new Error('连接中断'));
 function New(){const chat=useChat();return <button onClick={()=>void chat.newSession()}>新建测试</button>;}
 renderWith(<><New/><Viewer tag="a"/></>);await waitFor(()=>expect(view('a')).toContain('session=s1'));
 fireEvent.click(screen.getByText('新建测试'));await waitFor(()=>expect(view('a')).toContain('新建对话失败'));expect(view('a')).toContain('历史第一句');
});

it('调用层发送失败立即解除等待，重试保留附件与选定版本',async()=>{
 const attachments=[{id:'file1',name:'产品说明.txt',size:20,ext:'.txt',filePath:'C:\\资料\\产品说明.txt'}];
 const context={page:'chat',selection:{kind:'task' as const,id:'t',label:'作品',variantId:'v2'}};
 send.mockRejectedValueOnce(new Error('IPC 连接失败'));
 function Controls(){const chat=useChat();return <><button onClick={()=>chat.send('参考附件',attachments,context)}>带附件发送</button><button onClick={chat.retry}>重试附件</button></>;}
 renderWith(<><Controls/><Viewer tag="a"/></>);await waitFor(()=>expect(view('a')).toContain('session=s1'));
 fireEvent.click(screen.getByText('带附件发送'));await waitFor(()=>expect(view('a')).toContain('消息发送失败'));expect(view('a')).toContain('busy=false');
 fireEvent.click(screen.getByText('重试附件'));expect(send).toHaveBeenLastCalledWith('参考附件',attachments,context);
});
it('切档后忽略旧请求的迟到错误',async()=>{
 let reject!:(e:Error)=>void;send.mockImplementationOnce(()=>new Promise((_,r)=>{reject=r;}));
 renderWith(<><Sender/><Viewer tag="a"/></>);await waitFor(()=>expect(view('a')).toContain('session=s1'));
 fireEvent.click(screen.getByText('发送'));act(()=>emit({type:'state-changed',chatReset:true}));
 await act(async()=>reject(new Error('旧请求失败')));expect(view('a')).not.toContain('旧请求失败');
});
