import { useEffect, useState } from "react";
import { confirmDialog } from "@/lib/uiDialog";
import type { MetricEntry, PlanTask, PublishRecord } from "@gravity/core";
import { CHANNEL_LABELS } from "@gravity/core";
import { Loader2, Save, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface OverviewItem {
  record: PublishRecord;
  task: PlanTask | null;
  latestMetric: MetricEntry | null;
}

export const METRIC_FIELDS: { key: keyof MetricEntry; label: string }[] = [
  { key: "views", label: "观看/播放/阅读" },
  { key: "likes", label: "点赞" },
  { key: "comments", label: "评论" },
  { key: "favorites", label: "收藏" },
];

/** 单条发布记录的数据回填行(数据中心用) */
export default function MetricRow({
  item,
  onSaved,
  onDeleted,
}: {
  item: OverviewItem;
  onSaved: (items: OverviewItem[]) => void;
  onDeleted: (recordId: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedTip, setSavedTip] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const init: Record<string, string> = {};
    for (const f of METRIC_FIELDS) {
      const v = item.latestMetric?.[f.key];
      init[f.key as string] = v === undefined || v === null ? "" : String(v);
    }
    setValues(init);
  }, [item.record.id, item.latestMetric]);

  async function save() {
    setSaving(true);
    const payload: Record<string, number | undefined> = {};
    for (const f of METRIC_FIELDS) {
      const raw = values[f.key as string];
      payload[f.key as string] = raw === "" ? undefined : Number(raw) || 0;
    }
    const next = (await window.gravity.metrics.record(item.record.id, payload)) as OverviewItem[];
    onSaved(next);
    setSaving(false);
    setSavedTip(true);
    setTimeout(() => setSavedTip(false), 1500);
  }

  async function remove() {
    if (!(await confirmDialog("删除这条发布记录及其数据回填？不会删除小红书平台上的作品。"))) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await window.gravity.publish.remove(item.record.id);
      onDeleted(item.record.id);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <Badge>{CHANNEL_LABELS[item.record.channel]}</Badge>
        {/* 作品已由用户在平台删除并在任务详情里确认过。记录与历史指标保留(这是有意的
            —— 同一任务的多次发布要留痕),但**必须标出来**:否则这里和有效作品长得一样,
            用户会对着一篇已经没了的作品回填数据,读取失败还不知道为什么。
            任务详情里的口径是「已删除 / 已替换」,这里统一用「已删除」。 */}
        {item.record.deletedAt && (
          <Badge variant="outline" className="border-amber-300 text-amber-700">
            已删除
          </Badge>
        )}
        {item.record.source === "external" && <Badge variant="outline">已有作品</Badge>}
        <span className="line-clamp-1 flex-1 text-sm">{item.task?.topic ?? item.record.title ?? (item.record.source === "external" ? "抖音已有作品" : "(任务已删除)")}</span>
        <span className="text-xs text-muted-foreground">
          {item.record.source === "external" ? "导入于 " : ""}{new Date(item.record.publishedAt).toLocaleDateString("zh-CN")}
        </span>
      </div>
      <a
        className="mt-1 block break-all text-xs text-muted-foreground underline-offset-2 hover:underline"
        href={item.record.url}
        target="_blank"
        rel="noreferrer"
      >
        {item.record.url}
      </a>
      {item.latestMetric?.retainedMetrics && <p className="mt-2 text-xs text-muted-foreground">本次缺失，沿用历史值：{Object.entries(item.latestMetric.retainedMetrics).map(([key, info]) => `${key}（${new Date(info!.capturedAt).toLocaleString("zh-CN")}，${info!.source === "manual" ? "补录" : "浏览器采集"}）`).join("；")}</p>}
      {item.latestMetric?.collection && <p className="mt-2 text-xs text-muted-foreground">浏览器采集 · 累计作品指标 · {item.latestMetric.collection.completeness === "partial" ? "部分指标不可见" : item.latestMetric.collection.metrics.views ? "播放量及三项互动指标已获取" : "三项指标已获取"}{Object.values(item.latestMetric.collection.metrics).some((m) => m.precision === "approximate") ? " · 含平台约数" : ""}。{Object.entries(item.latestMetric.collection.metrics).map(([key, m]) => `${key === "views" ? "播放" : key === "likes" ? "点赞" : key === "favorites" ? "收藏" : "评论"}：${m.rawText ?? "未显示"}`).join("；")}</p>}
      <div className="mt-2.5 grid grid-cols-3 gap-2 md:grid-cols-6">
        {METRIC_FIELDS.map((f) => (
          <div key={f.key as string}>
            <div className="mb-1 text-[11px] text-muted-foreground">{f.label}</div>
            <Input
              type="number"
              className="h-8"
              value={values[f.key as string] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [f.key as string]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />} 保存数据
        </Button>
        {savedTip && <span className="text-xs text-emerald-600">已保存</span>}
        {item.latestMetric && (
          <span className="text-[11px] text-muted-foreground">
            上次回填:{new Date(item.latestMetric.capturedAt).toLocaleString("zh-CN")}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void remove()}
          disabled={deleting}
          className="ml-auto text-muted-foreground hover:text-destructive"
        >
          {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />} 删除
        </Button>
      </div>
      {deleteError && <p className="mt-2 text-xs text-destructive">删除失败：{deleteError}</p>}
    </div>
  );
}
