import { afterEach, expect, it, vi } from "vitest";
import { startDeletionMonitor } from "./deletionMonitor";

afterEach(() => vi.useRealTimers());

it("启动后只核实最近的知乎文章，并把 missing 回写；非文章和外部作品跳过", async () => {
  vi.useFakeTimers();
  const verifyRecord = vi.fn(async () => ({ status: "missing" as const, detail: "列表里没有" }));
  const verifyPublishRecord = vi.fn(async () => ({ record: { id: "r1", taskId: "t", deletionSuspectedAt: 9 } }));
  const onChecked = vi.fn();
  const monitor = startDeletionMonitor({
    api: {
      listPublishOverview: vi.fn(async () => ({ overview: [
        { record: { id: "r1", taskId: "t", channel: "zhihu", source: "gravity", url: "https://zhuanlan.zhihu.com/p/2103101056288814189", accountId: "a", publishedAt: Date.now(), title: "标题" }, task: null, latestMetric: null },
        { record: { id: "r2", taskId: "t", channel: "zhihu", source: "gravity", url: "https://www.zhihu.com/question/1/answer/2", accountId: "a", publishedAt: Date.now() }, task: null, latestMetric: null },
        { record: { id: "r3", taskId: "t", channel: "zhihu", source: "external", url: "https://zhuanlan.zhihu.com/p/3", accountId: "a", publishedAt: Date.now() }, task: null, latestMetric: null },
      ] })),
      listMediaAccounts: vi.fn(async () => ({ accounts: [{ id: "a", channel: "zhihu", profileUrl: "https://www.zhihu.com/people/slug" }] })),
      verifyPublishRecord,
    } as never,
    records: { canVerify: () => true, verifyRecord } as never,
    online: () => true,
    authenticated: () => true,
    onChecked,
  });
  await monitor.checkNow();
  expect(verifyRecord).toHaveBeenCalledTimes(1);
  expect(verifyRecord).toHaveBeenCalledWith(expect.objectContaining({ expectedAccountId: "slug", expectedNoteId: "2103101056288814189" }));
  expect(verifyPublishRecord).toHaveBeenCalledWith("r1", "missing", "列表里没有");
  expect(onChecked).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), true);
  monitor.stop();
});

it("浏览器离线或插件不支持时不触发核实", async () => {
  vi.useFakeTimers();
  const verifyRecord = vi.fn();
  const monitor = startDeletionMonitor({
    api: { listPublishOverview: async () => ({ overview: [] }), listMediaAccounts: async () => ({ accounts: [] }), verifyPublishRecord: vi.fn() } as never,
    records: { canVerify: () => false, verifyRecord } as never,
    online: () => true,
    authenticated: () => true,
  });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(verifyRecord).not.toHaveBeenCalled();
  monitor.stop();
});
