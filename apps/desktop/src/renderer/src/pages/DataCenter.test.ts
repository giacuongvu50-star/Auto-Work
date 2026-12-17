import { describe, expect, it } from "vitest";
import type { OverviewItem } from "@/components/data/MetricRow";
import { summarizeMetrics } from "./DataCenter";

describe("数据中心作品指标作用域", () => {
  it('播放量约数保留标记，未知播放不当作零', () => {
    const samples = [{ record: { id: 'bili' }, latestMetric: { views: 12000, collection: { metrics: { views: { precision: 'approximate' } } } } }, { record: { id: 'old' }, latestMetric: { likes: 0 } }] as OverviewItem[];
    expect(summarizeMetrics(samples, '').coverage.views).toMatchObject({ value: 12000, known: 1, approximate: true });
  });
  const items = [
    { record: { id: "work-1" }, latestMetric: { comments: 4, likes: 1, favorites: 2 } },
    { record: { id: "work-2" }, latestMetric: { comments: 8, likes: 3, favorites: 5 } },
  ] as OverviewItem[];

  it("选择作品后只返回该作品指标", () => {
    expect(summarizeMetrics(items, "work-1")).toMatchObject({ comments: 4, likes: 1, favorites: 2 });
    expect(summarizeMetrics(items, "work-2")).toMatchObject({ comments: 8, likes: 3, favorites: 5 });
  });

  it("未选择作品时才汇总全部作品", () => {
    expect(summarizeMetrics(items, "")).toMatchObject({ comments: 12, likes: 4, favorites: 7 });
  });

  it("缺失指标不计作已采集的零，真实零仍计入覆盖数", () => {
    const partial = [
      { record: { id: "douyin" }, latestMetric: { likes: 5, comments: 0 } },
      { record: { id: "zhihu" }, latestMetric: null },
    ] as OverviewItem[];
    expect(summarizeMetrics(partial, "douyin")).toMatchObject({
      count: 1,
      coverage: { likes: { value: 5, known: 1 }, comments: { value: 0, known: 1 }, favorites: { value: 0, known: 0 } },
    });
    expect(summarizeMetrics(partial, "")).toMatchObject({
      count: 2,
      coverage: { likes: { value: 5, known: 1 }, comments: { value: 0, known: 1 }, favorites: { value: 0, known: 0 } },
    });
  });

  it("平台约数在汇总中保留约数标记", () => {
    const approximate = [{
      record: { id: "note" },
      latestMetric: {
        likes: 12000,
        collection: { metrics: { likes: { precision: "approximate" } } },
      },
    }] as OverviewItem[];
    expect(summarizeMetrics(approximate, "").coverage.likes).toMatchObject({ value: 12000, known: 1, approximate: true });
  });
});
