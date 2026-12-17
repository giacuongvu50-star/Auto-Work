import { afterEach, describe, expect, it, vi } from "vitest";
import { parseVisibleCount, type MediaAccount } from "@gravity/core";
import { AccountCollector } from "./accounts";
import { ACCOUNT_READ_VERSION, type AccountReadTask } from "../../../../../packages/core/src/collection/accounts/account-collection";

const uid = "aaaaaaaaaaaaaaaaaaaaaaaa";
function setup() {
  const account = { id: "a", profileId: "p", channel: "xiaohongshu", profileUrl: `https://www.xiaohongshu.com/user/profile/${uid}` } as MediaAccount;
  const api = {
    getContextKey: vi.fn(() => "session1"),
    getActiveProfile: vi.fn(async () => ({ profile: { id: "p" } })),
    listMediaAccounts: vi.fn(async () => ({ accounts: [account] })),
    updateMediaAccount: vi.fn(async (_id: string, _patch: Partial<MediaAccount>) => ({ ok: true })),
  };
  const c = new AccountCollector(api);
  const send = vi.fn(); c.connect(send); c.receive({ type: "ACCOUNT_CAPABILITIES", version: 1 });
  const reply = (patch = {}) => {
    const task = send.mock.calls[0][0].task as AccountReadTask;
    c.receive({ type: "ACCOUNT_RESULT", taskId: task.taskId, result: { protocolVersion: ACCOUNT_READ_VERSION, taskId: task.taskId, sourceAccountId: uid, loggedAccountId: uid, metrics: { followerCount: parseVisibleCount("123"), followingCount: parseVisibleCount("0"), noteCount: parseVisibleCount(null), totalLikes: parseVisibleCount("1.2万") }, ...patch } });
  };
  return { c, api, send, reply };
}
afterEach(() => vi.useRealTimers());
describe("账号插件采集", () => {
  it("仅通过现有 API 保存精确指标，缺失和约数不覆盖旧值", async () => {
    const { c, api, send, reply } = setup();
    const work = c.refresh("a"); await vi.waitFor(() => expect(send).toHaveBeenCalled()); reply();
    expect(await work).toMatchObject({ ok: true, followerCount: 123, followingCount: 0 });
    expect(api.updateMediaAccount).toHaveBeenCalledWith("a", { followerCount: 123, followingCount: 0, lastStatsSyncAt: expect.any(Number) });
  });
  it("旧插件明确提示升级，不进入等待", async () => {
    const { c } = setup(); c.disconnect(); c.connect(() => {});
    await expect(c.refresh("a")).rejects.toThrow("0.3.0");
  });
  it("账号身份不匹配不能写入", async () => {
    const { c, api, send, reply } = setup(); const work = c.refresh("a");
    const failure = expect(work).rejects.toThrow("不一致");
    await vi.waitFor(() => expect(send).toHaveBeenCalled()); reply({ loggedAccountId: "bbbbbbbbbbbbbbbbbbbbbbbb" });
    await failure; expect(api.updateMediaAccount).not.toHaveBeenCalled();
  });
  it("切换会话后旧结果不能提交", async () => {
    const { c, api, send, reply } = setup(); const work = c.refresh("a"); const failure = expect(work).rejects.toThrow("已变化");
    await vi.waitFor(() => expect(send).toHaveBeenCalled()); api.getContextKey.mockReturnValue("session2"); reply();
    await failure; expect(api.updateMediaAccount).not.toHaveBeenCalled();
  });
  it("断连结束等待并解锁；迟到结果不写入", async () => {
    const { c, api, send, reply } = setup(); const work = c.refresh("a"); const failure = expect(work).rejects.toThrow("断开");
    await vi.waitFor(() => expect(send).toHaveBeenCalled()); c.disconnect(); await failure; reply();
    expect(api.updateMediaAccount).not.toHaveBeenCalled();
  });
  it("浏览器无响应会超时，下一次可以重试", async () => {
    vi.useFakeTimers(); const { c, send } = setup(); const work = c.refresh("a"); const failure = expect(work).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(90_001); await failure;
    const second = c.refresh("a"); const disconnected = expect(second).rejects.toThrow("断开");
    await vi.advanceTimersByTimeAsync(1); expect(send.mock.calls.filter(([m])=>m.type==='ACCOUNT_READ')).toHaveLength(2); expect(send).toHaveBeenCalledWith(expect.objectContaining({type:'ACCOUNT_CANCEL'})); c.disconnect(); await disconnected;
  });
  it("等待期间切换档案或修改主页，拒绝旧结果", async () => {
    const { c, api, send, reply } = setup(); const work = c.refresh("a"); const failure = expect(work).rejects.toThrow("绑定已变化");
    await vi.waitFor(() => expect(send).toHaveBeenCalled()); api.getActiveProfile.mockResolvedValue({ profile: { id: "other" } }); reply();
    await failure; expect(api.updateMediaAccount).not.toHaveBeenCalled();
  });
});
it('账号总体指标等待登录后自动保存，重复进度不重置等待',async()=>{
  vi.useFakeTimers();const {c,api,send,reply}=setup();const work=c.refresh('a');
  await vi.advanceTimersByTimeAsync(1);const task=send.mock.calls[0][0].task;
  c.receive({type:'ACCOUNT_PROGRESS',taskId:task.taskId,state:'waiting_login',message:'请登录 B'});
  await vi.advanceTimersByTimeAsync(100_000);expect(c.status().accountReadMessage).toBe('请登录 B');
  c.receive({type:'ACCOUNT_PROGRESS',taskId:task.taskId,state:'collecting'});reply();
  await expect(work).resolves.toMatchObject({ok:true});expect(api.updateMediaAccount).toHaveBeenCalledOnce();
});
function overviewFixture() {
  const end=new Date(Date.now()-86400000).toISOString().slice(0,10),start=new Date(Date.parse(end)-6*86400000).toISOString().slice(0,10);
  // channel 是 2026-09-23 加的必填项:快照形状各渠道不同(账号 id 形态、周期原文),
  // 校验要靠它选判据。不填的话知乎那种 slug 会被按小红书的 hex 规则拒掉
  return {channel:'xiaohongshu' as const,sourceAccountId:uid,capturedAt:Date.now(),period:{start,end,days:7 as const,rawText:`统计周期 ${start.slice(5)} 至 ${end.slice(5)}`},combinedLikesFavorites:parseVisibleCount('24'),metrics:Object.fromEntries(['impressions','views','coverClickRate','videoCompletionRate','likes','comments','favorites','shares','netFollowers','newFollowers','lostFollowers','profileVisitors'].map(k=>[k,{value:0,rawText:k.endsWith('Rate')?'0%':'0'}]))};
}
it('周期快照复用账号 API 保存并读回确认，旧服务端忽略字段时不假报成功',async()=>{
 for(const persist of [true,false]){
  const {c,api,send,reply}=setup();const account=(await api.listMediaAccounts()).accounts[0];
  if(persist)api.updateMediaAccount.mockImplementation(async (_id:string,patch:Partial<MediaAccount>)=>{Object.assign(account,patch);return {ok:true};});
  const work=c.refresh('a');const failure=persist?null:expect(work).rejects.toThrow('未保存总体数据');
  await vi.waitFor(()=>expect(send).toHaveBeenCalled());reply({creatorOverview:overviewFixture()});
  if(persist)expect(await work).toMatchObject({ok:true});else await failure;
 }
});
it('结束通知发送失败不覆盖已保存结果，且下一次刷新能继续',async()=>{
  const {c,api,send,reply}=setup();
  send.mockImplementation((message)=>{if(message.type==='ACCOUNT_CANCEL')throw Error('connection closed');});
  const work=c.refresh('a');await vi.waitFor(()=>expect(send).toHaveBeenCalled());reply();
  await expect(work).resolves.toMatchObject({ok:true});
  expect(api.updateMediaAccount).toHaveBeenCalledOnce();expect(c.status().accountReadMessage).toBe('');
  send.mockClear();const next=c.refresh('a');
  await vi.waitFor(()=>expect(send).toHaveBeenCalledWith(expect.objectContaining({type:'ACCOUNT_READ'})));reply();
  await expect(next).resolves.toMatchObject({ok:true});
});
it('超时后的结束通知失败不掩盖原始错误或锁住刷新',async()=>{
  vi.useFakeTimers();const {c,send}=setup();
  send.mockImplementation((message)=>{if(message.type==='ACCOUNT_CANCEL')throw Error('connection closed');});
  const work=c.refresh('a');const rejected=expect(work).rejects.toThrow('超时');
  await vi.advanceTimersByTimeAsync(90_001);await rejected;
  expect(c.status().accountReadMessage).toBe('');
  const next=c.refresh('a');const disconnected=expect(next).rejects.toThrow('断开');
  await vi.advanceTimersByTimeAsync(1);c.disconnect();await disconnected;
});

const douyinUid = "MS4wLjABAAAAabcdefghijklmnop";
async function setupDouyin(version: number) {
  const setupResult = setup();
  const account = (await setupResult.api.listMediaAccounts()).accounts[0];
  account.channel = "douyin"; account.profileUrl = `https://www.douyin.com/user/${douyinUid}`;
  setupResult.c.receive({ type: "ACCOUNT_CAPABILITIES", version });
  return { ...setupResult, account };
}
it("抖音旧插件拒绝派发，新插件按 v2 保存精确统计", async () => {
  const old = await setupDouyin(1);
  await expect(old.c.refresh("a")).rejects.toThrow("0.8.65");
  expect(old.send).not.toHaveBeenCalled();
  const { c, api, send, reply } = await setupDouyin(2);
  const work = c.refresh("a"); await vi.waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0][0].task).toMatchObject({ protocolVersion: "account-v2", platform: "douyin", expectedAccountId: douyinUid });
  reply({ protocolVersion: "account-v2", platform: "douyin", sourceAccountId: douyinUid, loggedAccountId: douyinUid });
  await expect(work).resolves.toMatchObject({ ok: true, followerCount: 123, followingCount: 0 });
  expect(api.updateMediaAccount).toHaveBeenCalledWith("a", { followerCount: 123, followingCount: 0, lastStatsSyncAt: expect.any(Number) });
});
it.each(["channel", "profile"])("抖音等待期间修改 %s 拒绝写回", async (change) => {
  const { c, api, send, reply, account } = await setupDouyin(2);
  const work = c.refresh("a"); const rejected = expect(work).rejects.toThrow("绑定已变化");
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  if (change === "channel") account.channel = "bilibili";
  else account.profileUrl = "https://www.douyin.com/user/MS4wLjABAAAAotheraccount";
  reply({ protocolVersion: "account-v2", platform: "douyin", sourceAccountId: douyinUid, loggedAccountId: douyinUid });
  await rejected; expect(api.updateMediaAccount).not.toHaveBeenCalled();
});

it.each([true, false])('内置读取独立于插件连接，账号匹配 %s', async matches => {
  const { api } = setup();
  const read = vi.fn(async (task: AccountReadTask) => ({
    protocolVersion: task.protocolVersion, taskId: task.taskId, sourceAccountId: uid,
    loggedAccountId: matches ? uid : "b".repeat(24),
    metrics: { followerCount: parseVisibleCount("123"), followingCount: parseVisibleCount("0"),
      noteCount: parseVisibleCount(null), totalLikes: parseVisibleCount("1.2万") },
  }));
  const collector = new AccountCollector(api, () => read);
  if (matches) {
    await expect(collector.refresh("a")).resolves.toMatchObject({ followerCount: 123 });
    expect(api.updateMediaAccount).toHaveBeenCalledWith("a", { followerCount: 123, followingCount: 0, lastStatsSyncAt: expect.any(Number) });
  } else {
    await expect(collector.refresh("a")).rejects.toThrow("不一致");
    expect(api.updateMediaAccount).not.toHaveBeenCalled();
  }
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ expectedAccountId: uid }), { profileId: "p", accountId: "a" });
});
