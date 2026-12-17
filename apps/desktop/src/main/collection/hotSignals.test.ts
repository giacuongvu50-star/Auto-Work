import { describe, expect, it } from "vitest";
import { HOT_SIGNAL_VERSION, type HotSignalResult } from "@gravity/core";
import { HotSignalCollector } from "./hotSignals";

function result(requestId: string): HotSignalResult {
  return {
    protocolVersion: HOT_SIGNAL_VERSION,
    requestId,
    platform: "xiaohongshu",
    sourcePage: "https://creator.xiaohongshu.com/new/inspiration",
    sourceName: "小红书创作中心 · 热点/灵感",
    adapterVersion: "xhs-creator-hot-1",
    capturedAt: Date.now(),
    loginState: "logged-in",
    items: [{ id: "topic-1", title: "创业计划书", url: "https://www.xiaohongshu.com/search_result?keyword=创业计划书", rank: 1 }],
  };
}

function ready() {
  const sent: unknown[] = [];
  const collector = new HotSignalCollector();
  collector.connect(message => sent.push(message));
  collector.receive({ type: "HOT_SIGNAL_CAPABILITIES", version: 1 });
  return { collector, sent };
}

describe("登录态热点收集器", () => {
  it("未连接或不支持时不发任务，直接抛可读错误", async () => {
    await expect(new HotSignalCollector().read("xiaohongshu")).rejects.toThrow("连接浏览器插件");
    const collector = new HotSignalCollector();
    collector.connect(() => {});
    await expect(collector.read("xiaohongshu")).rejects.toThrow("不支持热点读取");
  });

  it("下发任务、匹配 requestId 并通过严格校验后返回快照", async () => {
    const { collector, sent } = ready();
    const promise = collector.read("xiaohongshu", "abcdef1234567890abcdef12", "我的账号");
    expect(sent[0]).toMatchObject({ type: "HOT_SIGNAL_READ", task: { protocolVersion: HOT_SIGNAL_VERSION, platform: "xiaohongshu", expectedAccountId: "abcdef1234567890abcdef12", accountName: "我的账号" } });
    const task = (sent[0] as { task: { requestId: string } }).task;
    collector.receive({ type: "HOT_SIGNAL_RESULT", requestId: task.requestId, result: result(task.requestId) });
    await expect(promise).resolves.toMatchObject({ platform: "xiaohongshu", items: [{ id: "topic-1" }] });
  });

  it("插件错误原样转成用户可读错误；不合法结果不进入选题", async () => {
    const { collector, sent } = ready();
    const one = collector.read("xiaohongshu");
    const task = (sent[0] as { task: { requestId: string } }).task;
    collector.receive({ type: "HOT_SIGNAL_RESULT", requestId: task.requestId, error: "需要登录小红书创作中心" });
    await expect(one).rejects.toThrow("需要登录");

    const two = collector.read("xiaohongshu");
    const reads = sent.filter(message => (message as { type?: string }).type === "HOT_SIGNAL_READ") as { task: { requestId: string } }[];
    const second = reads.at(-1)!.task;
    collector.receive({ type: "HOT_SIGNAL_RESULT", requestId: second.requestId, result: { ...result(second.requestId), cookie: "stolen" } });
    await expect(two).rejects.toThrow("字段");
  });

  it("断开插件会让进行中的读取立即失败", async () => {
    const { collector } = ready();
    const promise = collector.read("douyin");
    collector.disconnect();
    await expect(promise).rejects.toThrow("断开");
  });
});
