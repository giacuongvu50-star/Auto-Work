import { useEffect, useRef } from "react";
import { CHANNEL_LABELS } from "@gravity/core";
import { ExternalLink, X } from "lucide-react";
import ChannelIcon from "@/components/layout/ChannelIcon";
import WorkTrendCard from "@/components/charts/WorkTrendCard";
import { Button } from "@/components/ui/button";
import type { OverviewItem } from "./MetricRow";

/** Native modal keeps focus inside the details and restores it to the triggering button. */
export default function WorkPerformanceDialog({ item, onClose }: { item: OverviewItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const title = item.task?.topic ?? item.record.title ?? "已登记作品";
  const fields = [["views", "阅读 / 播放"], ["likes", "点赞"], ["comments", "评论"], ["favorites", "收藏"]] as const;
  let url: string | undefined;
  try {
    const parsed = new URL(item.record.url);
    if (["https:", "http:"].includes(parsed.protocol)) url = parsed.href;
  } catch { /* A malformed legacy link must not prevent viewing its saved metrics. */ }
  return <dialog ref={dialog} className="gravity-work-performance-dialog" aria-labelledby="work-performance-title"
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="gravity-work-performance-body">
      <header><span><ChannelIcon channel={item.record.channel} size={28} />{CHANNEL_LABELS[item.record.channel]} · 作品表现</span><Button autoFocus size="icon" variant="ghost" onClick={onClose} aria-label="关闭作品详情"><X /></Button></header>
      <h2 id="work-performance-title">{title}</h2>
      <p className="text-xs text-muted-foreground">以下为已保存的累计指标，未经采集的指标显示为 —。</p>
      <dl className="gravity-work-performance-metrics">{fields.map(([key, label]) => {
        const value = item.latestMetric?.[key];
        const approximate = item.latestMetric?.retainedMetrics?.[key]?.precision === "approximate" || item.latestMetric?.collection?.metrics[key]?.precision === "approximate";
        return <div key={key}><dt>{label}</dt><dd>{typeof value === "number" && Number.isFinite(value) ? `${approximate ? "约" : ""}${value.toLocaleString("zh-CN")}` : "—"}</dd>{item.latestMetric?.retainedMetrics?.[key] && <small>沿用 {new Date(item.latestMetric.retainedMetrics[key]!.capturedAt).toLocaleString("zh-CN")}</small>}</div>;
      })}</dl>
      {item.latestMetric?.capturedAt && <p className="mb-4 text-xs text-muted-foreground">保存时间：{new Date(item.latestMetric.capturedAt).toLocaleString("zh-CN")}</p>}
      <WorkTrendCard recordId={item.record.id} title={title} refreshKey={item.latestMetric?.capturedAt ?? 0} />
      <footer>{url ? <a href={url} target="_blank" rel="noreferrer">打开平台作品 <ExternalLink size={15} /></a> : <span className="text-xs text-muted-foreground">作品链接不可用</span>}<Button variant="outline" onClick={onClose}>关闭</Button></footer>
    </div>
  </dialog>;
}
