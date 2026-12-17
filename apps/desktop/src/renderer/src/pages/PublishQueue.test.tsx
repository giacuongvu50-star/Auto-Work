// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { PublishJob } from "@gravity/core";
import PublishQueue from "./PublishQueue";
import { ViewContextProvider } from "@/components/chat/ViewContextProvider";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function job(status: PublishJob["status"] = "queued"): PublishJob {
  return {
    id: "job-1", taskId: "task-1", profileId: "profile-1", accountId: "account-1",
    channel: "xiaohongshu", status, scheduledAt: Date.now(), startedAt: null,
    finishedAt: null, attemptCount: 0, lastError: null, publishRecordId: null,
    payload: { variantId: "variant-1", title: "测试发布任务", body: "正文", hashtags: [], coverPaths: [] },
    createdAt: Date.now(),
  };
}

/**
 * 台账要的数据:尝试(listJobs)、记录(overview)、实时事件(subscribe),
 * 外加「核对链接」要的两样 —— 插件在线状态(collection.status)与该渠道的账号(accounts.list)。
 */
function stubPublish(more: Record<string, unknown> = {}) {
  const api = {
    listJobs: vi.fn().mockResolvedValue([]),
    overview: vi.fn().mockResolvedValue([]),
    subscribe: vi.fn().mockReturnValue(() => {}),
    ...more,
  };
  (window as unknown as { gravity: unknown }).gravity = {
    publish: api,
    collection: { status: vi.fn().mockResolvedValue({ online: true, pairCode: "pair" }) },
    accounts: { list: vi.fn().mockResolvedValue([{ id: "account-1", channel: "xiaohongshu", displayName: "本人" }]) },
  };
  return api;
}

/** 行里的操作要展开才看得到 —— 台账一行是任务,尝试收在展开区里 */
async function expandRow(title = "测试发布任务") {
  fireEvent.click(await screen.findByRole("button", { name: `展开 ${title}` }));
}

/**
 * 台账会把「展开的那一行」报给就地对话(docs/43 §2.4),所以要在 ViewContextProvider 里渲染。
 * 守卫是有意的:漏挂 Provider 时当场抛,好过合伙人静默拿不到上下文。
 */
function renderPage() {
  return render(
    <ViewContextProvider initialPage="queue">
      <PublishQueue />
    </ViewContextProvider>,
  );
}

it("删除队列任务后立即移除该行", async () => {
  const removeJob = vi.fn().mockResolvedValue({ ok: true });
  stubPublish({ listJobs: vi.fn().mockResolvedValue([job()]), removeJob });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderPage();

  await expandRow();
  fireEvent.click(await screen.findByRole("button", { name: "删除发布任务 测试发布任务" }));

  await waitFor(() => expect(removeJob).toHaveBeenCalledWith("job-1"));
  expect(screen.queryByText("测试发布任务")).not.toBeInTheDocument();
});

/**
 * 「核对中」要一直锁到**插件回报**,而不是锁到 `resumeExtension` 返回。
 *
 * 那个 promise 只等到「指令发出去」就完了(插件收到才开始跑,几十秒后才回报),所以按
 * promise 解锁的话按钮秒变回可点 —— 用户第二次点就撞上「插件正在执行上一次核对」
 * (2026-09-23 实机)。解锁的信号是行里的 `updatedAt` 动了。
 */
it("核对中一直锁着按钮，直到插件回报把 updatedAt 推一格", async () => {
  const extension = { executionId: "e", phase: "unknown", expectedAccountId: "a", updatedAt: 100, message: "结果待核对", submittedAt: 1 };
  const entry = { ...job("waiting_user_action"), payload: { ...job().payload, extension } };
  const listJobs = vi.fn().mockResolvedValue([entry]);
  const inspectExtension = vi.fn().mockResolvedValue(entry);
  stubPublish({ listJobs, inspectExtension });
  renderPage();

  await expandRow();
  fireEvent.click(await screen.findByRole("button", { name: "核对发布结果" }));
  await waitFor(() => expect(inspectExtension).toHaveBeenCalledWith("job-1"));
  // 指令发出去了,插件还在跑(updatedAt 没动)→ 按钮必须是「核对中…」且不可点
  expect(await screen.findByRole("button", { name: "核对中…" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "核对发布结果" })).not.toBeInTheDocument();

  // 插件回报了 → 服务端把 updatedAt 推一格 → 下一次轮询(5s)解锁
  listJobs.mockResolvedValue([{ ...entry, payload: { ...entry.payload, extension: { ...extension, updatedAt: 200 } } }]);
  await waitFor(() => expect(screen.getByRole("button", { name: "核对发布结果" })).toBeEnabled(), { timeout: 10_000 });
}, 20_000);

/**
 * 2026-09-24:作品链接的**常驻来源是服务端 join 出来的 `job.record.url`**,不再只靠会话事件。
 * 原先刷新页面后历史成功行就没有「查看」—— 台账等于半空,「检查/核对链接」也无从落脚
 * (见 `docs/41` §6)。
 */
it("从服务端加载的已发布任务也能看到作品链接（不依赖会话事件）", async () => {
  const url = "https://zhuanlan.zhihu.com/p/2086108662800578313";
  const entry = { ...job("published"), channel: "zhihu" as const, publishRecordId: "rec-1", record: { url, deletedAt: null } };
  stubPublish({ listJobs: vi.fn().mockResolvedValue([entry]) });
  renderPage();
  expect(await screen.findByRole("link", { name: /查看作品/ })).toHaveAttribute("href", url);
});

/**
 * 「核对链接」搬进台账(2026-09-24):它让**插件到浏览器里读页面**,把「这条作品在不在、
 * 是哪一篇」问实 —— 与「检查链接」(桌面端发 HEAD,平台能给的才给)分工不同。
 */
it("核对链接：插件在线时带上任务、账号与文案版本去核对，成功给出「未新增发布记录」", async () => {
  const url = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
  const capture = vi.fn().mockResolvedValue({ status: "saved", url, message: "已从浏览器核对并保存作品链接" });
  stubPublish({
    listJobs: vi.fn().mockResolvedValue([{ ...job("published"), publishRecordId: "rec-1" }]),
    overview: vi.fn().mockResolvedValue([
      { record: { id: "rec-1", taskId: "task-1", channel: "xiaohongshu", url, publishedAt: 1, variantId: "variant-1" }, task: null, latestMetric: null },
    ]),
    captureFromBrowser: capture,
  });
  renderPage();

  fireEvent.click(await screen.findByRole("button", { name: "核对发布结果" }));
  // 已有有效记录、且这次尝试没被删除 → 带上 jobId(发布助手那条路同款判据)
  await waitFor(() => expect(capture).toHaveBeenCalledWith({
    taskId: "task-1", accountId: "account-1", variantId: "variant-1", jobId: "job-1",
  }));
  expect(await screen.findByText(/未新增发布记录/)).toBeTruthy();
});

/**
 * 读到的是**另一篇**、或标题与方案不一致时:**绝不替用户认**,停下来让他拍板。
 * 这是「无人值守也不许默认同意」那条规则在界面上的落点(见 docs/41 §3.4)。
 */
it("核对读到另一篇时停下来让用户拍板，确认后把确认项带回去", async () => {
  const url = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
  const capture = vi.fn()
    .mockResolvedValueOnce({
      status: "needs_confirmation", noteUrl: `https://www.xiaohongshu.com/explore/${"c".repeat(24)}`,
      noteTitle: "读到的标题", expectedTitle: "方案标题", replacesRecordId: "rec-old",
      previousUrl: url, previousPublishedAt: 1, titleMismatch: true,
    })
    .mockResolvedValue({ status: "saved", url, message: "作品已保存" });
  stubPublish({
    listJobs: vi.fn().mockResolvedValue([{ ...job("published"), publishRecordId: "rec-1" }]),
    overview: vi.fn().mockResolvedValue([
      { record: { id: "rec-1", taskId: "task-1", channel: "xiaohongshu", url, publishedAt: 1, variantId: "variant-1" }, task: null, latestMetric: null },
    ]),
    captureFromBrowser: capture,
  });
  renderPage();

  fireEvent.click(await screen.findByRole("button", { name: "核对发布结果" }));
  expect(await screen.findByText(/读到的是「读到的标题」/)).toBeTruthy();
  expect(screen.getByText(/作品标题与当前方案标题不一致/)).toBeTruthy();
  // 确认之前**什么都没落库** —— 这正是「不替用户认」的判据
  expect(capture).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "确认并保存" }));
  await waitFor(() => expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({
    replacesRecordId: "rec-old", replacementConfirmed: true, titleConfirmed: true,
  })));
});

it("插件没连上时「核对链接」不可用，并说明原因", async () => {
  stubPublish({ listJobs: vi.fn().mockResolvedValue([job("published")]) });
  (window as unknown as { gravity: { collection: { status: unknown } } }).gravity.collection.status =
    vi.fn().mockResolvedValue({ online: false, pairCode: "pair" });
  renderPage();

  const button = await screen.findByRole("button", { name: "核对发布结果" });
  await waitFor(() => expect(button).toBeDisabled());
  expect(screen.getByText(/暂不能核对：插件未连接/)).toBeTruthy();
});

it("发布中任务的删除按钮不可用", async () => {
  stubPublish({ listJobs: vi.fn().mockResolvedValue([job("uploading")]) });
  renderPage();
  await expandRow();
  expect(await screen.findByRole("button", { name: "删除发布任务 测试发布任务" })).toBeDisabled();
});

/**
 * 一行 = 一个任务:同一条任务的多次尝试收在**一行**里,不再各占一行。
 * 原先删了重发就是两行,而它们本来就是同一件事。
 */
it("同一任务的多次尝试归到一行，展开才看见", async () => {
  const first = { ...job("failed_abandoned"), id: "job-old", scheduledAt: 1 };
  const second = { ...job("published"), id: "job-new", scheduledAt: 2, finishedAt: 3 };
  stubPublish({ listJobs: vi.fn().mockResolvedValue([first, second]) });
  renderPage();

  expect(await screen.findAllByText("测试发布任务")).toHaveLength(1);
  expect(screen.getByText(/2 次尝试/)).toBeTruthy();
  await expandRow();
  // 两次尝试各有一个删除按钮 —— 同一行里它们同名,所以按「至少有一个」断言
  expect(await screen.findAllByRole("button", { name: "删除发布任务 测试发布任务" })).toHaveLength(2);
});

/**
 * 取消这一趟发布(2026-09-24,docs/41 §3.7)。界面只在**还没点过发布**的几个阶段给按钮;
 * 能不能取消仍由插件判断,拒了就把原因原样显示 —— 不假装成功。
 */
it("还没点过发布的尝试可以取消；插件拒绝时把原因显示出来", async () => {
  const extension = { executionId: "e", phase: "uploading", expectedAccountId: "a", updatedAt: 1, message: "正在上传", submittedAt: 0 };
  const entry = { ...job("uploading"), payload: { ...job().payload, extension } };
  const cancelExtension = vi.fn().mockResolvedValue({ ok: false, reason: "已经点过发布了，不能取消" });
  stubPublish({ listJobs: vi.fn().mockResolvedValue([entry]), cancelExtension });
  renderPage();

  await expandRow();
  fireEvent.click(await screen.findByRole("button", { name: "取消这次发布" }));
  await waitFor(() => expect(cancelExtension).toHaveBeenCalledWith("job-1"));
  expect(await screen.findByText(/没能取消：已经点过发布了/)).toBeTruthy();
});

it("点过发布的尝试不给取消按钮 —— 提交不可逆，摆个按不动的按钮只会误导", async () => {
  const extension = { executionId: "e", phase: "reviewing", expectedAccountId: "a", updatedAt: 1, message: "审核中", submittedAt: 1 };
  const entry = { ...job("platform_reviewing"), payload: { ...job().payload, extension } };
  stubPublish({ listJobs: vi.fn().mockResolvedValue([entry]) });
  renderPage();
  await expandRow();
  expect(screen.queryByRole("button", { name: "取消这次发布" })).toBeNull();
});

/**
 * 「我已在<平台>删除」是**用户断言**,不是探测结果 —— 服务端从不核对平台,删没删由用户说了算。
 * 两步(先勾选再点确认)是为了防误点:它会让这条记录不再计入在发作品。
 *
 * 2026-09-24 真机:平台上删了一篇,数据中心仍显示两篇 —— 就是这条没确认。
 */
it("确认删除是两步，且**两种意图分开**：未勾选时都不可点，勾选后各带各的意图", async () => {
  const url = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
  const confirmDeleted = vi.fn().mockResolvedValue({ ok: true });
  stubPublish({
    listJobs: vi.fn().mockResolvedValue([{ ...job("published"), publishRecordId: "rec-1" }]),
    overview: vi.fn().mockResolvedValue([
      { record: { id: "rec-1", taskId: "task-1", channel: "xiaohongshu", url, publishedAt: 1, variantId: "variant-1" }, task: null, latestMetric: null },
    ]),
    confirmDeleted,
  });
  renderPage();

  await expandRow();
  // 「稍后重发」与「这篇不要了」是两件事(docs/41 §2.3):后者会把任务一起标已跳过
  const later = await screen.findByRole("button", { name: "删除，稍后重发" });
  const retire = screen.getByRole("button", { name: "删除，这篇不要了" });
  expect(later).toBeDisabled();
  expect(retire).toBeDisabled();

  fireEvent.click(screen.getByRole("checkbox", { name: /我已在小红书删除/ }));
  expect(later).toBeEnabled();
  expect(retire).toBeEnabled();

  fireEvent.click(later);
  await waitFor(() => expect(confirmDeleted).toHaveBeenCalledWith("rec-1", { retireTask: false }));

  // 确认完勾选会被清掉(防误点),第二次要重新勾
  fireEvent.click(screen.getByRole("checkbox", { name: /我已在小红书删除/ }));
  fireEvent.click(screen.getByRole("button", { name: "删除，这篇不要了" }));
  await waitFor(() => expect(confirmDeleted).toHaveBeenLastCalledWith("rec-1", { retireTask: true }));
});

it("已确认删除的记录不再给确认控件", async () => {
  const url = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
  stubPublish({
    listJobs: vi.fn().mockResolvedValue([]),
    overview: vi.fn().mockResolvedValue([
      { record: { id: "rec-1", taskId: "task-1", channel: "xiaohongshu", url, publishedAt: 1, deletedAt: 2 }, task: null, latestMetric: null },
    ]),
  });
  renderPage();
  // 没有任务信息、也没有尝试 → 行的标题为空,展开按钮按 taskId 命名
  await expandRow("task-1");
  expect(screen.queryByRole("button", { name: /^删除，/ })).toBeNull();
  expect(screen.getByText("已删除")).toBeTruthy();
});

it("调度跳转时直接筛选并展开目标任务，目标原在后页也无需翻页寻找",async()=>{
 const jobs=Array.from({length:35},(_,i)=>({...job(),id:`job-${i}`,taskId:`task-${i}`,payload:{...job().payload,title:`任务${i}`}}));
 stubPublish({listJobs:vi.fn().mockResolvedValue(jobs)});
 render(<ViewContextProvider><PublishQueue initialTaskId="task-34"/></ViewContextProvider>);
 expect(await screen.findByRole("button",{name:"收起 任务34"})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"展开 任务0"})).toBeNull();
});

it('知乎记录确认删除后台账显示待重发，旧尝试不再把任务显示为已发布', async () => {
  let deleted = false;
  const url = 'https://zhuanlan.zhihu.com/p/2091505476714369252';
  stubPublish({
    listJobs: vi.fn().mockResolvedValue([{ ...job('published'), channel: 'zhihu', publishRecordId: 'rec-1', record: { url, deletedAt: null } }]),
    overview: vi.fn(async () => [{ record: { id: 'rec-1', taskId: 'task-1', channel: 'zhihu', url, publishedAt: 1, deletedAt: deleted ? 2 : null }, task: { status: deleted ? 'ready' : 'published' }, latestMetric: null }]),
    confirmDeleted: vi.fn(async () => { deleted = true; return { ok: true }; }),
  });
  renderPage(); await expandRow();
  fireEvent.click(screen.getByRole('checkbox', { name: /我已在知乎删除/ }));
  fireEvent.click(screen.getByRole('button', { name: '删除，稍后重发' }));
  expect(await screen.findByText('待重发')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '查看' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '收起 测试发布任务' }));
  expect(document.querySelector('.gravity-ledger-status')).not.toHaveTextContent('已发布');
});
it('核对未读到已登记作品时显示核对未通过，不宣称仍已发布', async () => {
  stubPublish({ listJobs: vi.fn().mockResolvedValue([job('published')]), captureFromBrowser: vi.fn().mockRejectedValue(new Error('文章不在创作中心列表里')) });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '核对发布结果' }));
  expect(await screen.findByText('核对未通过')).toBeInTheDocument();
  expect(document.querySelector('.gravity-ledger-status')).not.toHaveTextContent('已发布');
});

it('待处理任务可直达对应文案方案，调整不会触发投稿或重试',async()=>{
 const blocked={...job('waiting_user_action'),lastError:'标题共28字，最多20字，请缩短后重新排期'};
 const api=stubPublish({listJobs:vi.fn().mockResolvedValue([blocked])});
 const adjust=vi.fn();
 render(<ViewContextProvider initialPage="queue"><PublishQueue onAdjustContent={adjust}/></ViewContextProvider>);
 fireEvent.click(await screen.findByRole('button',{name:'去调整内容：测试发布任务'}));
 expect(adjust).toHaveBeenCalledWith({taskId:'task-1',variantId:'variant-1',profileId:'profile-1'});
 expect(screen.getByText(blocked.lastError)).toBeVisible();
 expect(api.listJobs).toHaveBeenCalled();
});

it('同任务多个已提交尝试只在任务行保留一个核对入口，核对最新尝试',async()=>{
 const old={...job('waiting_user_action'),id:'old',scheduledAt:100,payload:{...job().payload,extension:{executionId:'old-e',phase:'unknown',expectedAccountId:'a',submittedAt:1,updatedAt:2}}};
 const latest={...old,id:'latest',scheduledAt:200,status:'platform_reviewing',payload:{...old.payload,extension:{...old.payload.extension,executionId:'new-e',phase:'platform_reviewing',submittedAt:3,updatedAt:4}}};
 const inspectExtension=vi.fn().mockResolvedValue(latest);
 stubPublish({listJobs:vi.fn().mockResolvedValue([old,latest]),inspectExtension});renderPage();
 await expandRow();
 expect(screen.getAllByRole('button',{name:'核对发布结果'})).toHaveLength(1);
 expect(screen.queryByRole('button',{name:'核对结果'})).toBeNull();
 expect(screen.queryByRole('button',{name:'检查链接'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'核对发布结果'}));
 await waitFor(()=>expect(inspectExtension).toHaveBeenCalledWith('latest'));
});

it('最新尝试没有回执时仍核对同任务此前未归档的投稿，不读取普通页面', async () => {
  const older = { ...job('waiting_user_action'), id: 'submitted', createdAt: 1, payload: { ...job().payload, extension: { executionId: 'e', expectedAccountId: 'a', phase: 'unknown', updatedAt: 1, submittedAt: 1 } } };
  const inspectExtension = vi.fn().mockResolvedValue(older), captureFromBrowser = vi.fn(), resumeExtension = vi.fn();
  stubPublish({ listJobs: vi.fn().mockResolvedValue([job('failed_abandoned'), older]), inspectExtension, captureFromBrowser, resumeExtension });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '核对发布结果' }));
  await waitFor(() => expect(inspectExtension).toHaveBeenCalledWith('submitted'));
  expect(captureFromBrowser).not.toHaveBeenCalled();
  expect(resumeExtension).not.toHaveBeenCalled();
});
it('没有提交回执的插件任务展开处理入口，核对不会继续发布或读取后台', async () => {
  const entry = { ...job('waiting_user_action'), payload: { ...job().payload, extension: { executionId: 'e', expectedAccountId: 'a', phase: 'needs_action', updatedAt: 1 } } };
  const captureFromBrowser = vi.fn(), resumeExtension = vi.fn();
  stubPublish({ listJobs: vi.fn().mockResolvedValue([entry]), captureFromBrowser, resumeExtension });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '核对发布结果' }));
  expect(await screen.findByText(/尚未收到这次任务的提交回执/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '已手动发布，从作品详情页读取' })).toBeTruthy();
  expect(captureFromBrowser).not.toHaveBeenCalled();
  expect(resumeExtension).not.toHaveBeenCalled();
});
it('历史发布任务缺少回执时打开人工核对表单，不读取创作者后台', async () => {
  const captureFromBrowser = vi.fn();
  stubPublish({ listJobs: vi.fn().mockResolvedValue([job('waiting_user_action')]), captureFromBrowser });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '核对发布结果' }));
  expect(await screen.findByLabelText('人工核对发布结果')).toBeTruthy();
  expect(captureFromBrowser).not.toHaveBeenCalled();
});
it('已发布的插件任务仍核对平台回执，并使用回执链接，不要求普通详情页', async () => {
 const url='https://www.xiaohongshu.com/explore/'+'b'.repeat(24);
 const done={...job('published'),createdAt:200,scheduledAt:1,publishRecordId:'record',payload:{...job().payload,extension:{executionId:'e',expectedAccountId:'a',submittedAt:1,updatedAt:2,phase:'published',noteUrl:url}}};
 const old={...job('waiting_user_action'),id:'old',createdAt:100,scheduledAt:999};
 const inspectExtension=vi.fn().mockResolvedValue(done),captureFromBrowser=vi.fn();
 stubPublish({listJobs:vi.fn().mockResolvedValue([old,done]),inspectExtension,captureFromBrowser});renderPage();
 expect(await screen.findByRole('link',{name:/查看作品/})).toHaveAttribute('href',url);
 fireEvent.click(screen.getByRole('button',{name:'核对发布结果'}));
 await waitFor(()=>expect(inspectExtension).toHaveBeenCalledWith(done.id));
 expect(captureFromBrowser).not.toHaveBeenCalled();
});

it('空台账提供任务入口，筛选为空可直接恢复全部记录',async()=>{
 stubPublish();const open=vi.fn();const view=render(<ViewContextProvider initialPage="queue"><PublishQueue onOpenTasks={open}/></ViewContextProvider>);
 fireEvent.click(await screen.findByRole('button',{name:'打开任务准备发布'}));expect(open).toHaveBeenCalledOnce();view.unmount();
 stubPublish({listJobs:vi.fn().mockResolvedValue([job()])});renderPage();await screen.findByRole('button',{name:'展开 测试发布任务'});
 fireEvent.change(screen.getByLabelText('搜索内容标题、编号或链接'),{target:{value:'找不到的标题'}});
 fireEvent.click(await screen.findByRole('button',{name:'清除筛选，查看全部'}));expect(await screen.findByRole('button',{name:'展开 测试发布任务'})).toBeTruthy();
});
