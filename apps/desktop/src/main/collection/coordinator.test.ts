import { describe, expect, it, vi } from "vitest";
import { parseVisibleCount, type CollectionBatch, type CollectionTask, type MediaAccount, type PublishRecord } from "@gravity/core";
import { CollectionCoordinator, type CollectionApi } from "./coordinator";
import { CollectionRunner } from "../../../../extension/src/background/taskRunner";

function setup() {
  const account = { id: "a", profileId: "p", channel: "xiaohongshu", profileUrl: "https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa" } as MediaAccount;
  const record = { id: "r", profileId: "p", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb" } as PublishRecord;
  const api: CollectionApi = {
    getContextKey: () => "test-session",
    getActiveProfile: async () => ({ profile: { id: "p" } }),
    listMediaAccounts: async () => ({ accounts: [account] }),
    listPublishOverview: async () => ({ overview: [{ record }] }),
    submitCollection: vi.fn<CollectionApi["submitCollection"]>(async (b) => ({ taskId: b.taskId, batchId: b.batchId, metricEntryId: "m", duplicate: false, completeness: "complete" })),
  };
  const c = new CollectionCoordinator(api);
  const sent: { type: string; task?: CollectionTask }[] = [];
  c.connect((m) => sent.push(m as (typeof sent)[number]));
  return { api, c, sent };
}
function result(task: CollectionTask): CollectionBatch {
  return { protocolVersion: "1.0", taskId: task.taskId, batchId: "1", profileId: task.profileId, accountId: task.accountId, publishRecordId: task.publishRecordId, platform: "xiaohongshu", sourceAccountId: task.expectedAccountId, loggedAccountId: task.expectedAccountId, noteId: task.noteId, capturedAt: Date.now(), adapterVersion: "xhs-visible-2", scope: "lifetime", metrics: { likes: parseVisibleCount("10"), favorites: parseVisibleCount("0"), comments: parseVisibleCount("2") } };
}
it('等待登录不会被原读取超时打断，确认身份后原任务自动提交',async()=>{
  vi.useFakeTimers();
  try {
    const {c,sent,api}=setup();await c.start('a','r');const task=sent[0].task!;
    await c.receive({type:'TASK_PROGRESS',taskId:task.taskId,state:'waiting_login',message:'请登录 B'});
    await vi.advanceTimersByTimeAsync(100_000);expect(c.status().state).toBe('waiting_login');
    await expect(c.start('a','r')).rejects.toThrow('尚未结束');
    await c.receive({type:'TASK_PROGRESS',taskId:task.taskId,state:'collecting'});
    await c.receive({type:'DATA_BATCH',batch:result(task)});
    expect(api.submitCollection).toHaveBeenCalledOnce();expect(c.status().state).toBe('complete');
  } finally {vi.useRealTimers();}
});
it('重复登录进度不延长截止时间，超时后拒绝迟到数据',async()=>{
  vi.useFakeTimers();
  try {
    const {c,sent,api}=setup();await c.start('a','r');const task=sent[0].task!;
    const progress={type:'TASK_PROGRESS',taskId:task.taskId,state:'waiting_login'};
    await c.receive(progress);await vi.advanceTimersByTimeAsync(300_000);await c.receive(progress);
    await vi.advanceTimersByTimeAsync(30_001);expect(c.status().state).toBe('failed');
    await expect(c.receive({type:'DATA_BATCH',batch:result(task)})).rejects.toThrow('终止');
    expect(api.submitCollection).not.toHaveBeenCalled();
  } finally {vi.useRealTimers();}
});
it('等待登录期间切换工作空间后不保存旧任务结果',async()=>{
  const {c,sent,api}=setup();await c.start('a','r');const task=sent[0].task!;
  await c.receive({type:'TASK_PROGRESS',taskId:task.taskId,state:'waiting_login'});
  api.getActiveProfile=async()=>({profile:{id:'other'}});
  await expect(c.receive({type:'DATA_BATCH',batch:result(task)})).rejects.toThrow('档案');
  expect(api.submitCollection).not.toHaveBeenCalled();
});
it('取消会中断插件的登录等待，迟到进度不发送',async()=>{
  const {c,sent}=setup();await c.start('a','r');const task=sent[0].task!;
  let options: import('../../../../extension/src/background/collection-read-options').CollectionReadOptions | undefined;
  let resolve!: (batch:CollectionBatch)=>void;
  const send=vi.fn();
  const runner=new CollectionRunner(async (_task,opts)=>{options=opts;return new Promise(r=>{resolve=r;});},send);
  const pending=runner.start(task);runner.cancel(task.taskId);
  expect(options!.signal!.aborted).toBe(true);
  options!.progress!('collecting','继续');resolve(result(task));await pending;
  expect(send).not.toHaveBeenCalled();c.cancel();
});
describe("采集运行状态", () => {
  it('服务端拒绝字段时显示真正原因并结束任务，不要求用户反复扫码',async()=>{
    const {c,api,sent}=setup();await c.start('a','r');
    vi.mocked(api.submitCollection).mockRejectedValueOnce(Object.assign(new Error('采集字段不合法'),{status:400}));
    await c.receive({type:'DATA_BATCH',batch:result(sent[0].task!)});
    expect(c.status()).toMatchObject({state:'failed',message:expect.stringContaining('采集字段不合法')});
    expect(sent.at(-1)?.type).toBe('CANCEL_TASK');
    await expect(c.retry()).rejects.toThrow('没有可重新提交');
  });
  it('客户端保留同一批次，断网后直接重新提交，不派发新的读取任务',async()=>{
    const {c,api,sent}=setup();await c.start('a','r');const batch=result(sent[0].task!);
    vi.mocked(api.submitCollection).mockRejectedValueOnce(Object.assign(new Error('服务端暂时不可用'),{status:503}));
    await c.receive({type:'DATA_BATCH',batch});expect(c.status().state).toBe('retryable');
    await c.retry();expect(c.status().state).toBe('complete');
    expect(vi.mocked(api.submitCollection).mock.calls.map(([b])=>b)).toEqual([batch,batch]);
    expect(sent.filter(m=>m.type==='START_TASK')).toHaveLength(1);
  });
  it('服务端已保存但插件回执发送失败，不把成功误报为提交失败',async()=>{
    const {c,api,sent}=setup();await c.start('a','r');const task=sent[0].task!;
    c.connect(()=>{throw Error('connection closed');});
    await c.receive({type:'DATA_BATCH',batch:result(task)});
    expect(c.status().state).toBe('complete');expect(api.submitCollection).toHaveBeenCalledOnce();
  });
  it("将已保存的发布标题作为查找提示传给插件，作品身份仍取链接 ID", async () => {
    const { api, c, sent } = setup();
    const overview = await api.listPublishOverview();
    overview.overview[0].record.title = "修改后的文章标题";
    api.listPublishOverview = async () => overview;
    await c.start("a", "r");
    expect(sent[0].task).toMatchObject({ title: "修改后的文章标题", noteId: "b".repeat(24) });
  });
  it("提交完成前不发 ACK，失败后保留相同批次重试", async () => {
    const { api, c, sent } = setup();
    await c.start("a", "r");
    expect(c.status()).toMatchObject({ publishRecordId: "r", noteId: "b".repeat(24) });
    const batch = result(sent[0].task!);
    vi.mocked(api.submitCollection).mockRejectedValueOnce(new Error("断线"));
    await c.receive({ type: "DATA_BATCH", batch });
    expect(sent.some((m) => m.type === "BATCH_ACK")).toBe(false);
    expect(c.status().state).toBe("retryable");
    await c.receive({ type: "DATA_BATCH", batch });
    expect(sent.at(-1)?.type).toBe("BATCH_ACK");
    expect(c.status().state).toBe("complete");
  });
  it("取消后迟到批次不会入库或改为成功", async () => {
    const { api, c, sent } = setup();
    await c.start("a", "r");
    const batch = result(sent[0].task!);
    c.cancel();
    await expect(c.receive({ type: "DATA_BATCH", batch })).rejects.toThrow("终止");
    expect(api.submitCollection).not.toHaveBeenCalled();
    expect(c.status().state).toBe("cancelled");
  });
  it("尚未连接时不能发起任务，已在采集时不能重复发起", async () => {
    const { c } = setup();
    await c.start("a", "r");
    await expect(c.start("a", "r")).rejects.toThrow("尚未结束");
    c.cancel(); c.disconnect();
    await expect(c.start("a", "r")).rejects.toThrow("配对");
  });
  it("切换 Gravity 登录用户或服务地址后，旧结果不进入新会话", async () => {
    const { api, c, sent } = setup();
    await c.start("a", "r");
    api.getContextKey = () => "another-session";
    await expect(c.receive({ type: "DATA_BATCH", batch: result(sent[0].task!) })).rejects.toThrow("会话");
    expect(api.submitCollection).not.toHaveBeenCalled();
  });
  it("插件重传复用同一批次，收到回执才释放内存", async () => {
    const { c, sent } = setup();
    await c.start("a", "r");
    const task = sent[0].task!;
    const read = vi.fn(async () => result(task));
    const send = vi.fn();
    const runner = new CollectionRunner(read, send);
    await runner.start(task);
    runner.retry();
    expect(read).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0]);
    runner.acknowledge({ taskId: task.taskId, batchId: "1", metricEntryId: "m", duplicate: false, completeness: "complete" });
    runner.retry();
    expect(send).toHaveBeenCalledTimes(2);
  });
});


describe("唤起浏览器的时机(2026-09-21 review follow-up)", () => {
  it("数据校验失败 → **不**唤起:非法请求不该先弹一个浏览器标签出来", async () => {
    const { api, c } = setup();
    const wake = vi.fn(async () => {});
    // 账号不属于当前档案 → coordinator.start 的校验会抛
    api.listMediaAccounts = async () => ({ accounts: [] });
    await expect(c.start("a", "r", wake)).rejects.toThrow("请选择当前档案的账号和作品");
    expect(wake).not.toHaveBeenCalled();
  });

  it("链接不是详情页 → 同样不唤起", async () => {
    const { api, c } = setup();
    const wake = vi.fn(async () => {});
    api.listPublishOverview = async () => ({ overview: [{ record: { id: "r", profileId: "p", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/user/profile/bbbbbbbbbbbbbbbbbbbbbbbb" } as PublishRecord }] });
    await expect(c.start("a", "r", wake)).rejects.toThrow("不是详情页");
    expect(wake).not.toHaveBeenCalled();
  });

  it("校验通过后唤起,且**在发任务之前** —— 顺序反了就等于没修", async () => {
    const { c, sent } = setup();
    const order: string[] = [];
    const wake = vi.fn(async () => { order.push("wake"); });
    c.connect((m) => { order.push((m as { type: string }).type); sent.push(m as never); });
    await c.start("a", "r", wake);
    expect(wake).toHaveBeenCalledOnce();
    expect(order.indexOf("wake")).toBeLessThan(order.indexOf("START_TASK"));
  });

  it("唤起失败(超时)→ 状态落到 failed 并抛出,不留一个卡住的 preparing", async () => {
    const { c } = setup();
    const wake = vi.fn(async () => { throw new Error("已在后台启动浏览器，但插件未连接。请确认 Chrome 或 Edge 已安装 Gravity 插件并完成首次配对"); });
    await expect(c.start("a", "r", wake)).rejects.toThrow("插件未连接");
    expect(c.status().state).toBe("failed");
    expect(c.status().message).toContain("插件未连接");
  });
});

it("作品读取超时后解除禁用，不会一直停在 collecting", async () => {
  vi.useFakeTimers();
  try {
    const { c } = setup(); await c.start("a", "r");
    await vi.advanceTimersByTimeAsync(150_001);
    expect(c.status()).toMatchObject({ state: "failed", message: expect.stringContaining("超时") });
    await c.start("a", "r"); expect(c.status().state).toBe("collecting"); c.cancel();
  } finally { vi.useRealTimers(); }
});
it("把页面读取的具体错误回传 Gravity", async () => {
  const { c, sent } = setup(); await c.start("a", "r");
  await c.receive({ type: "TASK_ERROR", taskId: sent[0].task!.taskId, error: "请刷新目标作品页" });
  expect(c.status()).toMatchObject({ state: "failed", message: "请刷新目标作品页" });
});

it('仅定时采集请求后台页面，手动读取使用前台页面', async () => {
  for (const background of [true, false]) {
    const { c, sent } = setup();
    await c.start('a', 'r', undefined, background);
    expect(sent[0]).toMatchObject({ type: 'START_TASK', task: { accountId: 'a', publishRecordId: 'r' } });
    if (background) expect(sent[0]).toHaveProperty('background', true);
    else expect(sent[0]).not.toHaveProperty('background');
    c.cancel();
  }
});
