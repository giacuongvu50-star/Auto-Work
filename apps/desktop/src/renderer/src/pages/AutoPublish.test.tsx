// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { PublishJob } from "@gravity/core";
import AutoPublish from "./AutoPublish";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const CONFIG = {
  enabledByChannel: {} as Record<string, boolean>,
  riskConsentByChannel: {} as Record<string, { at: number; version: string | null } | null>,
  freqPerDay: 3, humanizeMin: 8_000, humanizeMax: 20_000, consecutiveFailureThreshold: 3, healthDropPct: 30,
  deadlineHoursByChannel: {} as Record<string, number | null>,
};

function queuedJob(channel: PublishJob["channel"], lastError: string | null = null, dispatch?: "adapter" | "extension"): PublishJob {
  return {
    id: "job-1", taskId: "task-1", profileId: "p-1", accountId: "account-1", channel,
    status: "queued", scheduledAt: Date.now() - 1_000, startedAt: null, finishedAt: null,
    attemptCount: 0, lastError, publishRecordId: null,
    payload: { variantId: "v", title: "测试发布任务", body: "正文", hashtags: [], coverPaths: [], ...(dispatch ? { dispatch } : {}) },
    createdAt: Date.now(),
  };
}

function stub(over: {
  jobs?: PublishJob[];
  accounts?: unknown[];
  config?: typeof CONFIG;
  /** 插件连着没有 —— 「等条件」那一档的判据(默认连着,免得老用例全变成等条件) */
  publishReady?: boolean;
} = {}) {
  const api = {
    autoPublish: { get: vi.fn().mockResolvedValue(over.config ?? CONFIG), set: vi.fn().mockResolvedValue({ ok: true }) },
    publish: { listJobsByStatus: vi.fn().mockResolvedValue(over.jobs ?? []) },
    accounts: { list: vi.fn().mockResolvedValue(over.accounts ?? []) },
    collection: { status: vi.fn().mockResolvedValue({ publishReady: over.publishReady ?? true }) },
  };
  (window as unknown as { gravity: unknown }).gravity = api;
  return api;
}

/**
 * 这一页存在的理由是**调度视图**:任务静静躺在队列里时,用户得看得出是「在等」还是「根本不会发」。
 * 知乎现在没有无人值守发布 —— 那种渠道里的排队任务说成「在等」会让人一直等下去。
 */
it("没有无人值守执行器的渠道说「不会自动发」，不说「在等」", async () => {
  // 抖音/B站两条执行器都没有 —— 说成「在等」会让人一直等一个不会发生的事
  stub({ jobs: [queuedJob("douyin")] });
  render(<AutoPublish />);
  expect(await screen.findByText(/不会自动发/)).toBeTruthy();
});

it("知乎的排队任务走插件路径 —— 它不是「不会自动发」", async () => {
  stub({ jobs: [queuedJob("zhihu")], accounts: [{ id: "account-1", channel: "zhihu", displayName: "我的知乎号", consentAt: 1, consentVersion: null }] });
  render(<AutoPublish />);
  // 开关没开 → 卡在「等开关」,而不是「不会自动发」
  expect(await screen.findByText(/等开关/)).toBeTruthy();
  expect(screen.queryByText(/不会自动发/)).toBeNull();
});

it("小红书开了开关但还没到点、或开关没开，各说各的原因", async () => {
  const accounts = [{ id: "account-1", channel: "xiaohongshu", displayName: "本人", consentAt: 1, consentVersion: null }];
  stub({ jobs: [queuedJob("xiaohongshu")], accounts });
  const { unmount } = render(<AutoPublish />);
  // 默认配置里开关是关的 → 「等开关」
  expect(await screen.findByText(/等开关/)).toBeTruthy();
  unmount();

  stub({ jobs: [queuedJob("xiaohongshu")], accounts, config: { ...CONFIG, enabledByChannel: { xiaohongshu: true } } });
  render(<AutoPublish />);
  // 后台的调度器每 30 秒一轮 —— 到点且无闸门时,这里要如实说「下一轮就会发」
  expect(await screen.findByText(/下一轮就会发/)).toBeTruthy();
});

/**
 * 「等条件」(docs/41 §3.3)。这一档原先根本不存在:Chrome 没开时任务确实留在队列里
 * 一轮轮重试(调度器是对的),而这一页照旧绿字写着**「下一轮就会发」**—— 它永远发不出去,
 * 界面却在说马上就好。
 */
const ZHIHU_READY = {
  accounts: [{ id: "account-1", channel: "zhihu", displayName: "我的知乎号", consentAt: 1, consentVersion: null }],
  config: { ...CONFIG, enabledByChannel: { zhihu: true } },
};

/** 调度行里那句「等条件」—— 不能只匹配「等条件」三个字,策略卡上还有个同名标签 */
const HOLD_WAITING_CONDITIONS = /等待内置浏览器空闲/;

it("插件没连上时说「等条件」，不说「下一轮就会发」", async () => {
  stub({ jobs: [queuedJob("zhihu", null, "extension")], ...ZHIHU_READY, publishReady: false });
  render(<AutoPublish />);
  expect(await screen.findByText(HOLD_WAITING_CONDITIONS)).toBeTruthy();
  expect(screen.queryByText(/下一轮就会发/)).toBeNull();
});

it("插件连着就照常说「下一轮就会发」", async () => {
  stub({ jobs: [queuedJob("zhihu", null, "extension")], ...ZHIHU_READY, publishReady: true });
  render(<AutoPublish />);
  expect(await screen.findByText(/下一轮就会发/)).toBeTruthy();
});

it("⚠️ playwright 那条与插件无关：小红书的排队任务不该被说成「等条件」", async () => {
  stub({
    jobs: [queuedJob("xiaohongshu", null, "adapter")],
    accounts: [{ id: "account-1", channel: "xiaohongshu", displayName: "本人", consentAt: 1, consentVersion: null }],
    config: { ...CONFIG, enabledByChannel: { xiaohongshu: true } },
    publishReady: false,
  });
  render(<AutoPublish />);
  expect(await screen.findByText(/下一轮就会发/)).toBeTruthy();
  expect(screen.queryByText(HOLD_WAITING_CONDITIONS)).toBeNull();
});

it("等条件超时提示要写出来 —— 但等连接不再转成人工处理", async () => {
  stub();
  render(<AutoPublish />);
  expect(await screen.findByText("等待与恢复")).toBeTruthy();
  expect(screen.getByText("到计划当天结束")).toBeTruthy();
});

/**
 * 打开开关**先弹风险告知**:同意之前绝不落盘(PRD §6 的知情同意)。
 * 这条与「无人值守也不许默认同意」是同一条原则在配置面上的落点。
 */
it("打开开关先弹风险告知，同意之前不落盘", async () => {
  const api = stub();
  render(<AutoPublish />);

  fireEvent.click(await screen.findByRole("checkbox", { name: "启用小红书自动发布" }));
  expect(await screen.findByText(/自动发布风险告知及知情同意书/)).toBeTruthy();
  expect(api.autoPublish.set).not.toHaveBeenCalled();
});

it("关掉开关直接落盘，不再问一遍同意", async () => {
  const api = stub({ config: { ...CONFIG, enabledByChannel: { xiaohongshu: true } } });
  render(<AutoPublish />);

  fireEvent.click(await screen.findByRole("checkbox", { name: "启用小红书自动发布" }));
  expect(api.autoPublish.set).toHaveBeenCalledWith({ xhsEnabled: "0" });
});

it("不能自动发的渠道不给开关 —— 打开了却没有实现会把账号推向自动停用", async () => {
  stub();
  render(<AutoPublish />);
  // 抖音没有无人值守执行器；B站已接通插件执行器。
  // —— 只断言行为,别把「为什么不能」那句文案焊死在测试里(它会随进度改)
  expect(await screen.findByText("抖音")).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: /启用抖音自动发布/ })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /启用B站自动发布/ })).toBeNull();
  // 而小红书与知乎**有**开关(它们的无人值守已接通)
  expect(screen.getByRole("checkbox", { name: "启用小红书自动发布" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "启用知乎自动发布" })).toBeTruthy();
});

it("等待人工处理的任务留在调度列表，不承诺自动发布", async () => {
  const api = stub({ jobs: [{ ...queuedJob("zhihu", "登录状态已失效"), status: "waiting_user_action" }], ...ZHIHU_READY });
  const navigate = vi.fn();
  render(<AutoPublish onNavigate={navigate} />);
  expect(await screen.findByText(/等待人工处理：/)).toBeInTheDocument();
  expect(screen.getByText(/登录状态已失效/)).toBeInTheDocument();
  expect(screen.queryByText(/下一轮就会发/)).not.toBeInTheDocument();
  expect(api.publish.listJobsByStatus.mock.calls[0][0]).toContain("waiting_user_action");
  fireEvent.click(screen.getByRole("button", { name: "去发布台账看全部记录" }));
  expect(navigate).toHaveBeenCalledWith("queue");
});

it("执行中的插件任务显示实际阶段，不套用排队条件", async () => {
  stub({ jobs: [{ ...queuedJob("zhihu"), status: "uploading", payload: {
    ...queuedJob("zhihu").payload,
    extension: { phase: "submitting", message: "正在提交", updatedAt: Date.now(), expectedAccountId: "本人", executionId: "execution-1" },
  } }], ...ZHIHU_READY });
  render(<AutoPublish />);
  expect(await screen.findByText("正在提交")).toBeInTheDocument();
  expect(screen.queryByText(/下一轮就会发/)).not.toBeInTheDocument();
});

it("读取失败显示错误和重试，不能显示成没有任务", async () => {
  const api = stub();
  api.publish.listJobsByStatus.mockRejectedValueOnce(new Error("无法连接服务端"));
  render(<AutoPublish />);
  expect(await screen.findByRole("alert")).toHaveTextContent("调度任务读取失败：无法连接服务端");
  expect(screen.queryByText(/暂无未完成的发布任务/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  expect(await screen.findByText(/暂无未完成的发布任务/)).toBeInTheDocument();
});

it("策略读取失败不丢失已经读到的人工待处理任务", async () => {
  const api = stub({ jobs: [{ ...queuedJob("zhihu"), status: "waiting_user_action" }] });
  api.autoPublish.get.mockRejectedValue(new Error("策略暂不可用"));
  render(<AutoPublish />);
  expect(await screen.findByText(/等待人工处理：/)).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("发布策略读取失败");
});

it("刷新失败保留上次已加载的任务", async () => {
  const api = stub({ jobs: [{ ...queuedJob("zhihu"), status: "waiting_user_action" }] });
  api.autoPublish.get.mockRejectedValueOnce(new Error("策略暂不可用"));
  render(<AutoPublish />);
  expect(await screen.findByText(/等待人工处理：/)).toBeInTheDocument();
  api.publish.listJobsByStatus.mockRejectedValue(new Error("服务暂不可用"));
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("服务暂不可用"));
  expect(screen.getByText(/等待人工处理：/)).toBeInTheDocument();
});

it("插件离线跳转到服务与数据",async()=>{
 stub({jobs:[queuedJob("zhihu",null,"extension")],...ZHIHU_READY,publishReady:false});
 const onNavigate=vi.fn();render(<AutoPublish onNavigate={onNavigate}/>);
 fireEvent.click(await screen.findByRole("button",{name:"检查本地连接：测试发布任务"}));
 expect(onNavigate).toHaveBeenCalledWith("settings",{settingsSection:"services"});
});
it("等待授权跳转并定位对应账号",async()=>{
 stub({jobs:[queuedJob("xiaohongshu")],config:{...CONFIG,enabledByChannel:{xiaohongshu:true}},accounts:[{id:"account-1",channel:"xiaohongshu",displayName:"本人",consentAt:null}]});
 const onNavigate=vi.fn();render(<AutoPublish onNavigate={onNavigate}/>);
 fireEvent.click(await screen.findByRole("button",{name:"查看账号授权：测试发布任务"}));
 expect(onNavigate).toHaveBeenCalledWith("accounts",{accountId:"account-1"});
});
it("等待人工处理跳转到该任务的台账",async()=>{
 stub({jobs:[{...queuedJob("xiaohongshu"),status:"waiting_user_action"}]});
 const onNavigate=vi.fn();render(<AutoPublish onNavigate={onNavigate}/>);
 fireEvent.click(await screen.findByRole("button",{name:"去处理：测试发布任务"}));
 expect(onNavigate).toHaveBeenCalledWith("queue",{taskId:"task-1"});
});
it("查看渠道策略只定位开关，不擅自启用",async()=>{
 const scroll=vi.fn();HTMLElement.prototype.scrollIntoView=scroll;
 const api=stub({jobs:[queuedJob("xiaohongshu")],accounts:[{id:"account-1",channel:"xiaohongshu",displayName:"本人"}]});
 render(<AutoPublish onNavigate={vi.fn()}/>);
 fireEvent.click(await screen.findByRole("button",{name:"查看渠道策略：测试发布任务"}));
 expect(screen.getByRole("checkbox",{name:"启用小红书自动发布"})).toHaveFocus();
 expect(scroll).toHaveBeenCalled();expect(api.autoPublish.set).not.toHaveBeenCalled();
});

it('同任务多次发布合并计数，当前排期优先，旧待处理记录折叠保留',async()=>{
 const current={...queuedJob('xiaohongshu'),id:'new',createdAt:30,payload:{...queuedJob('xiaohongshu').payload,title:'新的排期标题'}};
 const old={...queuedJob('xiaohongshu'),id:'old',createdAt:20,status:'waiting_user_action' as const,lastError:'标题过长',payload:{...current.payload,title:'旧标题'}};
 stub({jobs:[old,{...old,id:'oldest',createdAt:10},current]});
 render(<AutoPublish onNavigate={vi.fn()}/>);
 expect(await screen.findByText('1 个任务 · 3 条发布记录')).toBeVisible();
 expect(screen.getByText('新的排期标题')).toBeVisible();
 const summary=screen.getByText('本任务其他发布记录 · 2 条 · 含待处理记录');
 const details=summary.closest('details')!;
 expect(details.open).toBe(false);
 expect(details.querySelectorAll('li')).toHaveLength(2);
 expect(screen.getByRole('table').querySelectorAll('tbody > tr')).toHaveLength(2);
 fireEvent.click(summary);
 expect(details.open).toBe(true);
});
it('不同任务不会因标题相同而合并',async()=>{
 const first=queuedJob('xiaohongshu');
 stub({jobs:[first,{...first,id:'second',taskId:'task-2'}]});
 render(<AutoPublish/>);
 expect(await screen.findByText('2 个任务 · 2 条发布记录')).toBeVisible();
 expect(screen.queryByText(/本任务其他发布记录/)).toBeNull();
});
it('后续已发布后，旧的未提交待处理尝试不再占据调度，其他真实待执行任务保留',async()=>{
 const old={...queuedJob('xiaohongshu'),id:'old',createdAt:10,status:'waiting_user_action' as const};
 const done={...old,id:'done',createdAt:20,status:'published' as const,publishRecordId:'record'};
 const fresh={...queuedJob('xiaohongshu'),id:'fresh',createdAt:30,payload:{...old.payload,title:'后续新排期'}};
 stub({jobs:[old,done,fresh]});render(<AutoPublish/>);
 expect(await screen.findByText('1 个任务 · 1 条发布记录')).toBeVisible();
 expect(screen.getByText('后续新排期')).toBeVisible();
 expect(screen.queryByText(/等待人工处理：/)).toBeNull();
});
it('另一账号的发布成功不掩盖当前账号待处理任务',async()=>{
 const old={...queuedJob('xiaohongshu'),createdAt:10,status:'waiting_user_action' as const};
 stub({jobs:[old,{...old,id:'done',accountId:'other',createdAt:20,status:'published',publishRecordId:'record'}]});render(<AutoPublish/>);
 expect(await screen.findByText(/等待人工处理：/)).toBeVisible();
});
it('手动重发关联的新作品记录会结束旧的未提交待处理显示',async()=>{
 const old={...queuedJob('xiaohongshu'),createdAt:10,status:'waiting_user_action' as const};
 const api=stub({jobs:[old]});
 Object.assign(api.publish,{overview:vi.fn().mockResolvedValue([{record:{id:'new',taskId:old.taskId,accountId:old.accountId,publishedAt:20,deletedAt:null}}])});
 render(<AutoPublish/>);
 await waitFor(()=>expect(api.publish.listJobsByStatus).toHaveBeenCalled());
 await waitFor(()=>expect(screen.queryByText(/等待人工处理：/)).toBeNull());
 expect(screen.queryByText('测试发布任务')).toBeNull();
});
