import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAccount, PlanTask, PublishOverviewItem } from "@gravity/core";
const repo = vi.hoisted(() => ({
  getActiveProfile: vi.fn(), getActivePlanBundle: vi.fn(), listMediaAccounts: vi.fn(), listPublishOverview: vi.fn(), listWeeklyReviews: vi.fn(),
}));
vi.mock("../repo", () => repo);
import { buildGrowthSnapshot, readGrowthData, liveWorks } from "./growthData";

const now = new Date(2026, 9, 8, 12);
function work(id: string, day: number, capturedDay?: number): PublishOverviewItem {
  return {
    record: { id, taskId: "same-task", channel: "xiaohongshu", title: id, source: "external", url: `https://example.com/${id}`, publishedAt: new Date(2026, 9, day, 12).getTime() },
    task: null,
    latestMetric: capturedDay ? { id: `m-${id}`, publishRecordId: id, capturedAt: new Date(2026, 9, capturedDay, 10).getTime(), views: 120, collection: { metrics: { views: { precision: "exact" } } } as never } : null,
  };
}
beforeEach(() => {
  vi.resetAllMocks(); repo.getActiveProfile.mockResolvedValue({ id: "p" }); repo.getActivePlanBundle.mockResolvedValue(null);
  repo.listMediaAccounts.mockResolvedValue([]); repo.listPublishOverview.mockResolvedValue([]); repo.listWeeklyReviews.mockResolvedValue([]);
});
describe("data-center evidence", () => {
  it("includes plugin observations of older works without miscounting weekly publications", () => {
    const snapshot = buildGrowthSnapshot([work("old", 1, 7), work("new", 6, 8), work("stale", 1, 2)], [], [], now);
    expect(snapshot.published.map(w => w.topic)).toEqual(["new"]);
    expect(snapshot.observedWorks?.map(w => w.topic)).toEqual(["old"]);
    expect(snapshot.observedWorks?.[0].metrics).toMatchObject({ source: "浏览器插件采集", views: 120, metricScope: "作品累计值，不是本周增量" });
    expect(snapshot.observedWorks?.[0].metrics?.likes).toBeUndefined();
  });
  it("preserves separate live works sharing a task, excludes explicit replaced/deleted records", () => {
    const a = work("a", 6), b = work("b", 7), c = work("c", 8), d = work("d", 8);
    c.record.replacesRecordId = "a"; d.record.deletedAt = now.getTime();
    expect(liveWorks([a, b, c, d]).map(w => w.record.id)).toEqual(["b", "c"]);
  });
  it("retains account periods and per-field provenance even when auto publishing is disabled", () => {
    const item = work("one", 6, 8);
    item.latestMetric!.retainedMetrics = { likes: { source: "manual", capturedAt: 100, precision: "exact" } };
    const account = { id: "a", channel: "xiaohongshu", displayName: "账号", autoDisabled: true, followerCount: 24, creatorOverview: { period: { label: "近30天" }, capturedAt: now.getTime(), metrics: { views: 1000 } } } as unknown as MediaAccount;
    const data = buildGrowthSnapshot([item], [account], [], now);
    expect(data.accountPeriods).toHaveLength(1); expect(data.accountSnapshots?.[0]).toMatchObject({ followerCount: 24, totalLikes: null });
    expect(JSON.parse(String(data.published[0].metrics?.retainedFields)).likes.source).toBe("manual");
  });
  it("separates weekly task status from the entire plan", () => {
    const tasks = [{ date: "2026-10-06", status: "review" }, { date: "2026-10-01", status: "published" }, { date: "2026-10-12", status: "todo" }] as PlanTask[];
    const data = buildGrowthSnapshot([], [], tasks, now);
    expect(data.taskStats).toEqual({ review: 1 }); expect(data.planTaskStats).toEqual({ review: 1, published: 1, todo: 1 }); expect(data.upcomingTasks).toHaveLength(1);
  });
  it("returns real task ids and recent report contents; never exposes account secrets", async () => {
    repo.getActivePlanBundle.mockResolvedValue({ plan: { id: "plan" }, tasks: [{ id: "t", date: "2026-10-08" }, { id: "other", date: "2026-10-09" }] });
    repo.listWeeklyReviews.mockResolvedValue([{ id: "old", createdAt: 1, summary: "旧结论" }, { id: "new", createdAt: 2, summary: "复用教程" }]);
    repo.listMediaAccounts.mockResolvedValue([{ id: "a", cookie: "secret-not-for-ai", accessToken: "private", displayName: "a" }]);
    const result = await readGrowthData("2026-10-08");
    expect(result.planId).toBe("plan"); expect(result.tasks[0].revision).toBeTypeOf("string");
    expect(result.tasks.map(t => t.id)).toEqual(["t"]); expect(result.reviews[0].summary).toBe("复用教程");
    expect(JSON.stringify(result)).not.toContain("secret-not-for-ai"); expect(JSON.stringify(result)).not.toContain("private");
  });
  it("rejects profile changes and data read failures instead of inventing an empty report", async () => {
    repo.getActiveProfile.mockResolvedValueOnce({ id: "p" }).mockResolvedValueOnce({ id: "other" });
    await expect(readGrowthData()).rejects.toThrow("档案已切换");
    repo.getActiveProfile.mockResolvedValue({ id: "p" }); repo.listPublishOverview.mockRejectedValue(new Error("采集库读取失败"));
    await expect(readGrowthData()).rejects.toThrow("采集库读取失败");
  });
});
