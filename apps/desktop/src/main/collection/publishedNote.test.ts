import { expect, it, vi } from "vitest";
import { PublishedNoteCollector } from "./publishedNote";

function setup(changeContext = false, wrongAuthor = false, records: { id: string; url: string; publishedAt: number }[] = [], readTitle = "标题") {
  let context = "session";
  const uid = "a".repeat(24);
  const api = {
    getContextKey: () => context,
    getActiveProfile: async () => ({ profile: { id: "p" } }),
    listMediaAccounts: async () => ({ accounts: [{ id: "a", profileId: "p", channel: "xiaohongshu", profileUrl: `https://www.xiaohongshu.com/user/profile/${uid}` }] }),
    getPlanTask: async () => ({ task: { id: "t", profileId: "p", contentId: "c", channel: "xiaohongshu", status: "ready" } }),
    getContent: async () => ({ content: { variants: [{ id: "v", title: "标题" }] } }),
    listPublishRecordsForTask: async () => ({ records }),
    capturePublishedNote: vi.fn(async () => ({ url: "saved", message: "已保存" })),
  };
  const collector = new PublishedNoteCollector(api as never);
  collector.connect((raw) => {
    const { task } = raw as { task: { requestId: string } };
    if (changeContext) context = "new-session";
    queueMicrotask(() => collector.receive({ type: "RECORD_RESULT", requestId: task.requestId, result: { requestId: task.requestId, loggedAccountId: uid, sourceAccountId: wrongAuthor ? "c".repeat(24) : uid, title: readTitle, url: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` } }));
  });
  return { collector, api };
}
const input = { taskId: "t", accountId: "a", variantId: "v" };
const liveRecord = { id: "old", url: `https://www.xiaohongshu.com/explore/${"d".repeat(24)}`, publishedAt: 7 };
it("浏览器刷新与列表核对超过十二秒时仍等待有效回执", async () => {
  vi.useFakeTimers();
  try {
    const { collector, api } = setup();
    collector.connect(raw => {
      const { task } = raw as { task: { requestId: string } };
      setTimeout(() => collector.receive({
        type: "RECORD_RESULT", requestId: task.requestId,
        result: { requestId: task.requestId, loggedAccountId: "a".repeat(24), sourceAccountId: "a".repeat(24), title: "标题", url: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` },
      }), 25_000);
    });
    collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
    const result = expect(collector.capture(input)).resolves.toMatchObject({ status: "saved" });
    await vi.advanceTimersByTimeAsync(25_000);
    await result;
    expect(api.capturePublishedNote).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
it("旧插件不支持读取时立即提示升级", async () => {
  const { collector, api } = setup();
  await expect(collector.capture(input)).rejects.toThrow("0.4.0");
  expect(api.capturePublishedNote).not.toHaveBeenCalled();
});
it("核实能力独立协商，missing 只回状态、不登记作品", async () => {
  const { collector, api } = setup();
  const send = vi.fn((raw: unknown) => {
    const { task } = raw as { task: { requestId: string } };
    queueMicrotask(() => collector.receive({ type: "RECORD_VERIFY_RESULT", requestId: task.requestId, status: "missing", detail: "列表里没有" }));
  });
  collector.connect(send);
  expect(collector.canVerify()).toBe(false);
  collector.receive({ type: "RECORD_VERIFY_CAPABILITIES", version: 1 });
  expect(collector.canVerify()).toBe(true);
  await expect(collector.verifyRecord({ expectedAccountId: "77-83-6-35-27", expectedNoteId: "123" }))
    .resolves.toMatchObject({ status: "missing", detail: "列表里没有" });
  expect(send).toHaveBeenCalledWith({ type: "RECORD_VERIFY", task: expect.objectContaining({ verifyOnly: true, expectedNoteId: "123" }) });
  expect(api.capturePublishedNote).not.toHaveBeenCalled();
});
it("身份验证通过后仅将白名单证据发给服务端", async () => {
  const { collector, api } = setup();
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await expect(collector.capture(input)).resolves.toEqual({ status: "saved", url: "saved", message: "已保存" });
  expect(api.capturePublishedNote).toHaveBeenCalledWith(expect.objectContaining({ ...input, profileId: "p", evidence: expect.objectContaining({ title: "标题" }) }));
});
it("重发读取会把已确认删除的旧作品 ID 传给插件排除", async () => {
  const { collector, api } = setup();
  const deletedNoteId = "d".repeat(24);
  // 重发的真实状态:旧作品已确认删除,**还没有**新的有效记录。
  // (若这里再塞一条 live 记录,那就不是重发而是「核对已有作品」了,语义不同。)
  api.listPublishRecordsForTask = async () => ({ records: [
    { id: "deleted", taskId: "t", channel: "xiaohongshu", url: `https://www.xiaohongshu.com/explore/${deletedNoteId}`, publishedAt: 1, deletedAt: 2 },
  ] });
  const send = vi.fn((raw: unknown) => {
    const { task } = raw as { task: { requestId: string } };
    queueMicrotask(() => collector.receive({ type: "RECORD_RESULT", requestId: task.requestId, result: { requestId: task.requestId, loggedAccountId: "a".repeat(24), sourceAccountId: "a".repeat(24), title: "标题", url: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` } }));
  });
  collector.connect(send);
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await collector.capture(input);
  expect(send).toHaveBeenCalledWith({ type: "RECORD_READ", task: expect.objectContaining({ excludedNoteIds: [deletedNoteId] }) });
});
it("核对已有记录时按作品 ID 认身份,不再要求当前 variant 能解析出标题", async () => {
  const { collector, api } = setup();
  const liveNoteId = "e".repeat(24);
  api.listPublishRecordsForTask = async () => ({ records: [
    { id: "live", taskId: "t", channel: "xiaohongshu", url: `https://www.xiaohongshu.com/explore/${liveNoteId}`, publishedAt: 3 },
  ] });
  // 用户界面上停着的这一版**已经不存在了**(内容被「重新生成」整体换过)
  api.getContent = async () => ({ content: { variants: [{ id: "另一个版本", title: "另一个标题" }] } });
  const send = vi.fn((raw: unknown) => {
    const { task } = raw as { task: { requestId: string } };
    queueMicrotask(() => collector.receive({ type: "RECORD_RESULT", requestId: task.requestId, result: { requestId: task.requestId, loggedAccountId: "a".repeat(24), sourceAccountId: "a".repeat(24), title: "当初发出去的标题", url: `https://www.xiaohongshu.com/explore/${liveNoteId}` } }));
  });
  collector.connect(send);
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await collector.capture(input);
  // 带着记录上的作品 ID 去读;标题对不上也不该拦(身份由作品 ID 认定)
  expect(send).toHaveBeenCalledWith({ type: "RECORD_READ", task: expect.objectContaining({ expectedNoteId: liveNoteId }) });
  expect(api.capturePublishedNote).toHaveBeenCalled();
});
it("读到的新作品不等于当前有效记录时先不落库，返回待确认说明", async () => {
  // 2026-09-23:手动重发的场景 —— 服务端替用户判断不了,回界面让他确认。
  const { collector, api } = setup(false, false, [liveRecord]);
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await expect(collector.capture(input)).resolves.toEqual(expect.objectContaining({
    status: "needs_confirmation", replacesRecordId: "old", previousUrl: liveRecord.url, previousPublishedAt: 7, titleMismatch: false,
  }));
  expect(api.capturePublishedNote).not.toHaveBeenCalled();
  // 用户确认后,按他确认的那条写下去
  await expect(collector.capture({ ...input, replacesRecordId: "old", replacementConfirmed: true }))
    .resolves.toEqual({ status: "saved", url: "saved", message: "已保存" });
  expect(api.capturePublishedNote).toHaveBeenLastCalledWith(expect.objectContaining({ replacesRecordId: "old", replacementConfirmed: true }));
});
it("确认期间有效记录被换掉时挡住，不去改用户没见过的记录", async () => {
  const { collector, api } = setup(false, false, [liveRecord]);
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await expect(collector.capture({ ...input, replacesRecordId: "别的记录", replacementConfirmed: true })).rejects.toThrow("有效作品已变化");
  expect(api.capturePublishedNote).not.toHaveBeenCalled();
});
it("标题被手动改过时先确认，确认后带 titleConfirmed 写入", async () => {
  const { collector, api } = setup(false, false, [], "改过的标题");
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await expect(collector.capture(input)).resolves.toEqual(expect.objectContaining({ status: "needs_confirmation", titleMismatch: true, expectedTitle: "标题", noteTitle: "改过的标题", replacesRecordId: null }));
  expect(api.capturePublishedNote).not.toHaveBeenCalled();
  await expect(collector.capture({ ...input, titleConfirmed: true })).resolves.toEqual({ status: "saved", url: "saved", message: "已保存" });
  expect(api.capturePublishedNote).toHaveBeenLastCalledWith(expect.objectContaining({ titleConfirmed: true }));
});
it.each([[true, false], [false, true]])("会话变化或作者不符不能写入", async (change, wrong) => {
  const { collector, api } = setup(change, wrong);
  collector.receive({ type: "RECORD_CAPABILITIES", version: 1 });
  await expect(collector.capture(input)).rejects.toThrow();
  expect(api.capturePublishedNote).not.toHaveBeenCalled();
});
it('重发时从权威历史补齐被替换记录，即使台账没有展示已删除行',async()=>{
 const {collector,api}=setup(false,false,[{...liveRecord,deletedAt:9} as typeof liveRecord]);
 collector.receive({type:'RECORD_CAPABILITIES',version:1});
 await collector.capture(input);
 expect(api.capturePublishedNote).toHaveBeenCalledWith(expect.objectContaining({replacesRecordId:'old'}));
});
it('显式重发关联保留给服务端校验，不被历史默认值覆盖',async()=>{
 const {collector,api}=setup(false,false,[{...liveRecord,deletedAt:9} as typeof liveRecord]);
 collector.receive({type:'RECORD_CAPABILITIES',version:1});
 await collector.capture({...input,replacesRecordId:'explicit'});
 expect(api.capturePublishedNote).toHaveBeenCalledWith(expect.objectContaining({replacesRecordId:'explicit'}));
});
