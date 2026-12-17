import { useCallback, useEffect, useMemo, useState } from "react";
import type { Channel, MetricEntry } from "@gravity/core";
import { buildMetricSeries, SERIES_METRIC_LABELS, seriesReadiness, type SeriesMetric } from "@gravity/core";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import TrendChart from "./TrendChart";
import { Button } from "@/components/ui/button";

/**
 * 选中作品的指标趋势(docs/46)。
 *
 * ## 三种「画不出来」要分开说
 *
 * 数据中心最常见的状态不是"有一条漂亮的曲线",而是**没数据**。而"没数据"有三种,
 * 用户要做的事完全不同:
 *
 * - **从没采过** → 去点「读取并保存」(需要浏览器插件);
 * - **采过但这个指标一直没读到** → 这个平台不给这个数,换个指标看(知乎读不到收藏就是这样);
 * - **只采过一次** → 有值但没有变化可画,绘制真实的单点与采集时间，不虚构连线。
 *
 * 统统写成「暂无数据」是最省事也最没用的做法:用户不知道该去做什么。
 */
const METRICS: SeriesMetric[] = ["views", "likes", "comments", "favorites", "shares"];
const RANGES: Array<{ days: number; label: string }> = [
  { days: 7, label: "7 天" },
  { days: 30, label: "30 天" },
];

export default function WorkTrendCard({ recordId, title, channel, onCollect, refreshKey = 0 }: { recordId: string; title: string; channel?: Channel; onCollect?: () => void; refreshKey?: number }) {
  const [entries, setEntries] = useState<MetricEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [metric, setMetric] = useState<SeriesMetric>("views");
  const [days, setDays] = useState(30);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setEntries(null);
    try {
      const rows = await Promise.resolve().then(() => window.gravity.metrics.history(recordId));
      setEntries(rows.map(row => {
        const normalized = { ...row };
        for (const key of ['views', 'likes', 'comments', 'favorites'] as const) {
          const value = row.collection?.metrics[key]?.value;
          if (typeof value === 'number' && Number.isFinite(value)) normalized[key] = value;
        }
        return normalized;
      }));
      setNow(Date.now());
      setError(null);
    } catch (e) {
      // 「读不出来」不能伪装成「没有数据」—— 前者要重试,后者要去采集
      setError(e instanceof Error ? e.message : "读取失败");
    }
  }, [recordId]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const series = useMemo(
    () => buildMetricSeries(entries ?? [], { metric, days, now }),
    [entries, metric, days, now],
  );
  const readiness = seriesReadiness(series);
  const metricLabel = (key: SeriesMetric) => key === 'views' ? (channel === 'douyin' || channel === 'bilibili' ? '播放量' : '阅读 / 播放量') : SERIES_METRIC_LABELS[key];
  const label = metricLabel(metric);
  const displayTitle = /^https?:\/\//i.test(title) ? '未命名作品' : title;

  return (
    <Card data-testid="work-trend" className="gravity-work-trend">
      <CardHeader className="pb-2">
        <CardTitle>{label}趋势</CardTitle><p className="gravity-trend-work-name" title={title}>{displayTitle}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* 筛选在图之上、一行摆开(dataviz:filters in one row above the charts) */}
        <div className="flex flex-wrap items-center gap-1">
          {METRICS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={cn(
                "rounded-md px-2 py-0.5 text-xs transition-colors",
                m === metric ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {metricLabel(m)}
            </button>
          ))}
          <span className="mx-1 h-3 w-px bg-border" />
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              onClick={() => setDays(r.days)}
              className={cn(
                "rounded-md px-2 py-0.5 text-xs transition-colors",
                r.days === days ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>

        {error && <div role="alert"><p className="text-sm text-destructive">读不出指标历史：{error}</p><Button variant="outline" onClick={() => void load()}>重新加载</Button></div>}
        {!error && entries === null && <p className="text-xs text-muted-foreground">加载中…</p>}

        {!error && entries !== null && readiness === "chart" && (
          <>
            <TrendChart series={series} label={label} />
            <p className="text-xs text-muted-foreground">
              {days} 天内采集 {series.points.length} 次
              {series.change !== null && (
                <span className={cn("ml-2 font-medium", series.change > 0 ? "text-emerald-600" : series.change < 0 ? "text-destructive" : "")}>
                  {series.change > 0 ? "+" : ""}{series.change}
                </span>
              )}
            </p>
          </>
        )}

        {!error && entries !== null && readiness === "single-point" && (
          <>
            <TrendChart series={series} label={label} />
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">当前仅有 1 个有效采集点，暂不连线。继续采集后按实际时间展示变化。</p>{onCollect && <Button variant="outline" onClick={onCollect}>采集这条作品</Button>}</div>
          </>
        )}

        {!error && entries !== null && readiness === "metric-missing" && (
          <p className="text-xs text-muted-foreground">
            这段时间保存过 {series.captureCount} 次，但尚未获取「{label}」。请重新采集或切换其他指标。
          </p>
        )}

        {!error && entries !== null && readiness === "never-captured" && (
          <p className="text-xs text-muted-foreground">
            所选时间范围内没有采集记录。可切换时间范围，或在「浏览器采集」中读取这条作品。
          </p>
        )}
      </CardContent>
    </Card>
  );
}
