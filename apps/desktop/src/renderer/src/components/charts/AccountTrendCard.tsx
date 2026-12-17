import { useCallback, useEffect, useMemo, useState } from "react";
import type { AccountStatSnapshot } from "@gravity/core";
import { ACCOUNT_METRIC_LABELS, buildAccountSeries, seriesReadiness, type AccountSeriesMetric } from "@gravity/core";
import { cn } from "@/lib/utils";
import TrendChart from "./TrendChart";

/**
 * 账号数据的趋势(docs/46 §6)。
 *
 * 在「账号快照落历史」之前这张图**根本画不出来** —— `media_accounts` 上那几列只存
 * 当前值,每次刷新被覆盖。所以曲线上的点数 = 你刷新过几次,而不是"过了几天"。
 * 这一点要在界面上说清:一天刷五次会得到五个点,而那不代表粉丝一天涨了五次。
 *
 * 空态与作品趋势同一套纪律(见 `WorkTrendCard`):三种"画不出来"分开说,
 * 「读不出来」单独报错不伪装成空。
 */
const METRICS: AccountSeriesMetric[] = ["followerCount", "totalLikes", "noteCount", "followingCount"];

export default function AccountTrendCard({ accountId, accountName, refreshKey = 0 }: { accountId: string; accountName: string; refreshKey?: number }) {
  const [snapshots, setSnapshots] = useState<AccountStatSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [metric, setMetric] = useState<AccountSeriesMetric>("followerCount");
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setSnapshots(null);
    try {
      const rows = await Promise.resolve().then(() => window.gravity.metrics.accountHistory(accountId));
      setSnapshots(rows);
      setNow(Date.now());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取失败");
    }
  }, [accountId]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const series = useMemo(
    () => buildAccountSeries(snapshots ?? [], { metric, days: 30, now }),
    [snapshots, metric, now],
  );
  const readiness = seriesReadiness(series);
  const label = ACCOUNT_METRIC_LABELS[metric];

  if (!error && snapshots !== null && readiness === "never-captured") {
    // 一次都没刷新过时不占版面:上面那块已经在说「尚未采集账号总体数据」了
    return null;
  }

  return (
    <div className="rounded-lg border border-border p-3" data-testid="account-trend">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <span className="mr-1 text-sm font-medium">{accountName} 的{label}变化</span>
        {METRICS.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMetric(m)}
            className={cn(
              "rounded-md px-2 py-0.5 text-xs transition-colors",
              m === metric ? "bg-primary text-white" : "text-muted-foreground hover:bg-muted",
            )}
          >
            {ACCOUNT_METRIC_LABELS[m]}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="text-xs text-destructive">读不出账号历史:{error}</p>}
      {!error && snapshots === null && <p className="text-xs text-muted-foreground">加载中…</p>}

      {!error && snapshots !== null && readiness === "chart" && (
        <>
          <TrendChart series={series} label={label} />
          <p className="text-xs text-muted-foreground">
            30 天内刷新 {series.points.length} 次
            {series.change !== null && (
              <span className={cn("ml-2 font-medium", series.change > 0 ? "text-emerald-600" : series.change < 0 ? "text-destructive" : "")}>
                {series.change > 0 ? "+" : ""}{series.change}
              </span>
            )}
            <span className="ml-2">· 点数 = 你刷新过几次,不是天数</span>
          </p>
        </>
      )}

      {!error && snapshots !== null && readiness === "single-point" && (
        <p className="text-xs text-muted-foreground">
          只刷新过一次:{label} <span className="font-medium text-foreground">{series.points[0].value}</span>。
          再刷新一次就能看到变化。
        </p>
      )}

      {!error && snapshots !== null && readiness === "metric-missing" && (
        <p className="text-xs text-muted-foreground">
          刷新过 {series.captureCount} 次,但每次都没读到「{label}」—— 这个平台多半不公开这个数,换个指标看看。
        </p>
      )}
    </div>
  );
}
