import { describe, expect, it } from "vitest";
import type { MetricEntry } from "../../types";
import { buildAccountSeries, buildMetricSeries, seriesReadiness } from "./metrics-series";

/**
 * 趋势图最容易骗人的地方不在画,而在**把没有的数说成 0**。
 * 这一套几乎全在盯那一件事,以及它的两个近亲:「没采过」与「采了但没这个数」要分得开、
 * 一个点不能算出「增长 0」。
 */

const T = (day: number, hour = 0) => new Date(`2026-09-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`).getTime();
const NOW = T(28, 12);

function entry(at: number, values: Partial<MetricEntry> = {}): MetricEntry {
  return { id: `m${at}`, publishRecordId: "r1", capturedAt: at, ...values } as MetricEntry;
}

describe("buildMetricSeries", () => {
  it("按时间升序,取出指定指标", () => {
    const s = buildMetricSeries([entry(T(26), { views: 100 }), entry(T(24), { views: 40 })], { metric: "views", now: NOW });
    expect(s.points.map((p) => p.value)).toEqual([40, 100]);
    expect(s.min).toBe(40);
    expect(s.max).toBe(100);
    expect(s.change).toBe(60);
  });

  /** 这条是整个文件的理由:缺失不是 0 */
  it("该指标缺失的快照**跳过**,不补 0", () => {
    const s = buildMetricSeries(
      [entry(T(24), { views: 40 }), entry(T(25), { likes: 3 }), entry(T(26), { views: 100 })],
      { metric: "views", now: NOW },
    );
    expect(s.points.map((p) => p.value)).toEqual([40, 100]);
    expect(s.points.some((p) => p.value === 0)).toBe(false);
    // 但「那天确实采过」这件事要留着 —— 界面靠它区分两种空
    expect(s.captureCount).toBe(3);
  });

  it("NaN / null 也当没读到", () => {
    const s = buildMetricSeries(
      [entry(T(24), { views: Number.NaN }), entry(T(25), { views: null as unknown as number }), entry(T(26), { views: 7 })],
      { metric: "views", now: NOW },
    );
    expect(s.points).toHaveLength(1);
  });

  it("只看窗口内的点", () => {
    const s = buildMetricSeries([entry(T(1), { views: 5 }), entry(T(26), { views: 50 })], { metric: "views", days: 7, now: NOW });
    expect(s.points).toHaveLength(1);
    expect(s.captureCount).toBe(1);
  });

  it("同一时刻重复采集取后写的那条", () => {
    const s = buildMetricSeries([entry(T(24), { views: 10 }), entry(T(24), { views: 12 })], { metric: "views", now: NOW });
    expect(s.points).toEqual([{ at: T(24), value: 12 }]);
  });

  /** 一个点给不出变化;给 0 会被读成「没涨」 */
  it("不足两个点时 change 是 null,不是 0", () => {
    expect(buildMetricSeries([entry(T(24), { views: 10 })], { metric: "views", now: NOW }).change).toBeNull();
    expect(buildMetricSeries([], { metric: "views", now: NOW }).change).toBeNull();
  });
});

describe("seriesReadiness:三种空要分开说", () => {
  it("两点以上 → 画线", () => {
    expect(seriesReadiness(buildMetricSeries([entry(T(24), { views: 1 }), entry(T(25), { views: 2 })], { metric: "views", now: NOW }))).toBe("chart");
  });

  it("只有一个点 → 显示单值(而不是一条没有斜率的线)", () => {
    expect(seriesReadiness(buildMetricSeries([entry(T(24), { views: 1 })], { metric: "views", now: NOW }))).toBe("single-point");
  });

  /** 「采过但这个平台不给这个数」≠「你还没采过」,两者的下一步动作完全不同 */
  it("采过但该指标一直没读到 → metric-missing", () => {
    expect(seriesReadiness(buildMetricSeries([entry(T(24), { likes: 3 })], { metric: "favorites", now: NOW }))).toBe("metric-missing");
  });

  it("压根没采过 → never-captured", () => {
    expect(seriesReadiness(buildMetricSeries([], { metric: "views", now: NOW }))).toBe("never-captured");
  });
});

describe("buildAccountSeries:账号快照走同一套纪律", () => {
  const snap = (at: number, v: Partial<Record<string, number>> = {}) => ({ id: `s${at}`, accountId: "a1", capturedAt: at, ...v });

  it("按指定字段取值,升序", () => {
    const s = buildAccountSeries(
      [snap(T(26), { followerCount: 120 }), snap(T(24), { followerCount: 100 })] as never,
      { metric: "followerCount", now: NOW },
    );
    expect(s.points.map((p) => p.value)).toEqual([100, 120]);
    expect(s.change).toBe(20);
  });

  /** 与作品指标同一条纪律:平台没给这个数时不能画成 0 */
  it("该字段缺失的快照跳过,不补 0", () => {
    const s = buildAccountSeries(
      [snap(T(24), { followerCount: 100 }), snap(T(25), { totalLikes: 9 }), snap(T(26), { followerCount: 130 })] as never,
      { metric: "followerCount", now: NOW },
    );
    expect(s.points.map((p) => p.value)).toEqual([100, 130]);
    expect(s.captureCount).toBe(3);
  });

  it("刷新过但这个平台不给该字段 → metric-missing(而不是「没刷新过」)", () => {
    const s = buildAccountSeries([snap(T(24), { followerCount: 100 })] as never, { metric: "noteCount", now: NOW });
    expect(seriesReadiness(s)).toBe("metric-missing");
  });
});
