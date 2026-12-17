import { describe, expect, it, vi } from "vitest";
import { REFERENCE_LIST_VERSION, type ReferenceListTask } from "@gravity/core";
import { ReferenceListCollector } from "./referenceCollector";

const xhsAccount = "a".repeat(24);
const xhsNote = "b".repeat(24);
const douyinAccount = "MS4wLjABAAAArefaccount01";
const douyinNote = "7429383993314807097";

type TestAccount = { id: string; profileId: string; channel: string; displayName?: string; profileUrl: string | null; autoDisabled: boolean };
function setup(accounts: TestAccount[] = [
  { id: "acct-xhs", profileId: "p", channel: "xiaohongshu", displayName: "小红书账号", profileUrl: `https://www.xiaohongshu.com/user/profile/${xhsAccount}`, autoDisabled: false },
  { id: "acct-dy", profileId: "p", channel: "douyin", displayName: "抖音账号", profileUrl: `https://www.douyin.com/user/${douyinAccount}`, autoDisabled: false },
]) {
  const captured: { task?: ReferenceListTask } = {};
  const collector = new ReferenceListCollector({
    getContextKey: () => "ctx",
    getActiveProfile: async () => ({ profile: { id: "p" } }),
    listMediaAccounts: async () => ({ accounts }),
  });
  collector.connect(message => {
    const task = (message as { task?: ReferenceListTask }).task;
    if (!task) return;
    captured.task = task;
    const item = task.platform === "xiaohongshu"
      ? { platformNoteId: xhsNote, platformUrl: `https://www.xiaohongshu.com/explore/${xhsNote}`, title: "收藏", kind: "video" as const, likes: 10, collectedAt: Date.now() }
      : { platformNoteId: douyinNote, platformUrl: `https://www.douyin.com/video/${douyinNote}`, title: "收藏", kind: "video" as const, collectedAt: Date.now() };
    setTimeout(() => collector.receive({
      type: "REFERENCE_RESULT",
      taskId: task.taskId,
      result: {
        protocolVersion: REFERENCE_LIST_VERSION,
        taskId: task.taskId,
        platform: task.platform,
        sourceAccountId: task.expectedAccountId,
        loggedAccountId: task.expectedAccountId,
        items: [item],
        nextCursor: null,
        sourcePage: task.platform === "xiaohongshu"
          ? `https://www.xiaohongshu.com/user/profile/${task.expectedAccountId}?tab=fav&subTab=note`
          : "https://www.douyin.com/user/self?showTab=favorite_collection",
        adapterVersion: "ref-test-1",
        capturedAt: Date.now(),
        loginState: "logged-in",
      },
    }), 0);
  });
  collector.receive({ type: "REFERENCE_CAPABILITIES", version: 2, platforms: ["xiaohongshu", "douyin"] });
  return { collector, captured };
}

describe("ReferenceListCollector v2", () => {
  it("从小红书主页链接解析平台账号 id，并发 v2 任务", async () => {
    const { collector, captured } = setup();
    const result = await collector.list("xiaohongshu", "acct-xhs", { limit: 10 });
    expect(captured.task).toMatchObject({
      protocolVersion: REFERENCE_LIST_VERSION,
      platform: "xiaohongshu",
      expectedAccountId: xhsAccount,
      limit: 10,
    });
    expect(captured.task?.accountName).toBe("小红书账号");
    expect(result.items[0]).toMatchObject({ platformNoteId: xhsNote, likes: 10 });
  });

  it("抖音用 sec_uid，且不会把本地 account id 当平台 id", async () => {
    const { collector, captured } = setup();
    const result = await collector.list("douyin", "acct-dy");
    expect(captured.task).toMatchObject({ platform: "douyin", expectedAccountId: douyinAccount, limit: 20 });
    expect(result.items[0]?.platformNoteId).toBe(douyinNote);
  });

  it("平台不支持、账号不属于当前档案、主页链接缺失时明确报错", async () => {
    const { collector } = setup([
      { id: "acct-xhs", profileId: "p", channel: "xiaohongshu", displayName: "号", profileUrl: null, autoDisabled: false },
      { id: "acct-dy", profileId: "other", channel: "douyin", displayName: "抖音", profileUrl: `https://www.douyin.com/user/${douyinAccount}`, autoDisabled: false },
    ]);
    await expect(collector.list("xiaohongshu", "acct-xhs")).rejects.toThrow("主页链接");
    await expect(collector.list("douyin", "acct-dy")).rejects.toThrow("不属于当前档案");
    collector.receive({ type: "REFERENCE_CAPABILITIES", version: 2, platforms: ["xiaohongshu"] });
    await expect(collector.list("douyin", "acct-dy")).rejects.toThrow("升级插件");
  });

  it("没有配对或能力时直接拒绝", async () => {
    const collector = new ReferenceListCollector({
      getContextKey: () => "ctx",
      getActiveProfile: async () => ({ profile: { id: "p" } }),
      listMediaAccounts: async () => ({ accounts: [] }),
    });
    await expect(collector.list("xiaohongshu", "acct")).rejects.toThrow("连接浏览器插件");
    collector.connect(vi.fn());
    await expect(collector.list("xiaohongshu", "acct")).rejects.toThrow("升级插件");
  });
});
