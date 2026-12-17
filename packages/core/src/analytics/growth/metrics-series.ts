// 引力场 Gravity · 指标序列(趋势图的数据形状,docs/46)
//
// 图表最容易骗人的地方不在画,而在**把没有的数说成 0**。指标快照里每个字段都是可选的
// (知乎读不到收藏、小红书某次没读到分享),而 `value ?? 0` 会让一条"没采到"的曲线
// 看起来像"掉到零" —— 那是会让人做出错误决定的错。
//
// 所以这里的规矩是:**缺失的点不进序列**(不是补 0,也不是插值)。一条线上少一个点,
// 视觉上是断的;而断的曲线至少是诚实的。

import type { MetricEntry } from "../../types";

/**
 * 账号级数据的一条历史快照(docs/46 §6)。
 *
 * 与 `MediaAccount` 上那几列的区别:那几列是**当前值**(每次刷新被覆盖),这是**那一刻的值**。
 * 不含 `creatorOverview` —— 它是平台算好的一段区间(近 30 日),不是时间点上的值,
 * 混进同一条曲线会变成两种口径叠在一起。
 */
export interface AccountStatSnapshot {
  id: string;
  accountId: string;
  capturedAt: number;
  followerCount?: number;
  followingCount?: number;
  noteCount?: number;
  totalLikes?: number;
}

/** 账号能画趋势的指标 */
export type AccountSeriesMetric = "followerCount" | "followingCount" | "noteCount" | "totalLikes";

export const ACCOUNT_METRIC_LABELS: Record<AccountSeriesMetric, string> = {
  followerCount: "粉丝",
  followingCount: "关注",
  noteCount: "作品数",
  totalLikes: "累计获赞",
};

/** 能画趋势的指标 —— 与 `MetricEntry` 上的数值字段一一对应 */
export type SeriesMetric = "views" | "likes" | "comments" | "favorites" | "shares";

export const SERIES_METRIC_LABELS: Record<SeriesMetric, string> = {
  views: "阅读",
  likes: "点赞",
  comments: "评论",
  favorites: "收藏",
  shares: "分享",
};

export interface SeriesPoint {
  at: number;
  value: number;
}

export interface MetricSeries {
  metric: SeriesMetric;
  points: SeriesPoint[];
  /** 窗口内**采集过几次**(含该指标缺失的那些)—— 用来区分「没采过」与「采了但没这个数」 */
  captureCount: number;
  min: number;
  max: number;
  /** 首尾之差;点不足两个时为 null(**不编增长**) */
  change: number | null;
}

export interface BuildSeriesOptions {
  metric: SeriesMetric;
  /** 只看最近几天;不传 = 全部 */
  days?: number;
  /** 当下时刻,由调用方传(可测) */
  now: number;
}

/**
 * 把一条作品的指标快照整理成一条可画的序列。
 *
 * - 升序;同一毫秒的多条取**最后一条**(重复采集时后写的更准);
 * - 该指标缺失的快照**跳过**(见文件头);
 * - `change` 只有两点以上才给 —— 一个点算不出变化,给 0 会被读成「没涨」。
 */
export function buildMetricSeries(entries: MetricEntry[], options: BuildSeriesOptions): MetricSeries {
  const { metric, days, now } = options;
  const since = days ? now - days * 86_400_000 : -Infinity;
  const inWindow = entries.filter((e) => typeof e.capturedAt === "number" && e.capturedAt >= since);

  const byTime = new Map<number, number>();
  for (const entry of [...inWindow].sort((a, b) => a.capturedAt - b.capturedAt)) {
    const value = entry[metric];
    // undefined / null / NaN 都当「这次没读到」—— 不是 0
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    byTime.set(entry.capturedAt, value);
  }

  const points = [...byTime.entries()].map(([at, value]) => ({ at, value })).sort((a, b) => a.at - b.at);
  const values = points.map((p) => p.value);
  return {
    metric,
    points,
    captureCount: inWindow.length,
    min: values.length ? Math.min(...values) : 0,
    max: values.length ? Math.max(...values) : 0,
    change: points.length >= 2 ? points[points.length - 1].value - points[0].value : null,
  };
}

/**
 * 账号快照 → 序列。**与作品指标同一套纪律**(缺失不进序列、不足两点不给 change),
 * 所以直接复用上面那套:把快照映射成同形状的东西再走一遍,而不是复制一份逻辑。
 */
export function buildAccountSeries(
  snapshots: AccountStatSnapshot[],
  options: { metric: AccountSeriesMetric; days?: number; now: number },
): MetricSeries {
  const asEntries = snapshots.map((s) => ({
    id: s.id,
    publishRecordId: s.accountId,
    capturedAt: s.capturedAt,
    // 借道 views 这一格:下面只按同一个键取值,键名叫什么不影响语义
    views: s[options.metric],
  })) as unknown as MetricEntry[];
  return buildMetricSeries(asEntries, { metric: "views", days: options.days, now: options.now });
}

/**
 * 「这条序列现在能画吗」—— 界面据此决定画线、显示单值,还是给采集引导。
 *
 * 分三种而不是两种:**没采过**与**采过但这个指标没读到**要分开说。前者是「去采」,
 * 后者是「这个平台不给这个数」,给的建议完全不同。
 */
export type SeriesReadiness = "chart" | "single-point" | "metric-missing" | "never-captured";

export function seriesReadiness(series: MetricSeries): SeriesReadiness {
  if (series.points.length >= 2) return "chart";
  if (series.points.length === 1) return "single-point";
  return series.captureCount > 0 ? "metric-missing" : "never-captured";
}
