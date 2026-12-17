import { useState } from "react";
import type { Asset, ContentVariant, PlanTask } from "@gravity/core";
import { Button } from "@/components/ui/button";
import { PLACEHOLDER_TAG } from "@/lib/fileUrl";
import StudioPanel from "../video/studio/StudioPanel";

export interface MaterialImageRequest {
  task: PlanTask; variant: ContentVariant; label: string; purpose?: "cover" | "illustration";
  onReturn: (asset: Asset) => void | Promise<void>;
}

/** A separate studio session retains its source slot and never replaces the general image workspace. */
export default function MaterialImageCreation({ task, variant, label, purpose = "illustration", onCancel, onReturn }: {
  task: PlanTask; variant: ContentVariant; label: string; purpose?: "cover" | "illustration";
  onCancel: () => void; onReturn: (asset: Asset) => void | Promise<void>;
}) {
  const [generated, setGenerated] = useState<{ filePath: string; assetId?: string; placeholder?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [studioBusy, setStudioBusy] = useState(false);
  const [error, setError] = useState("");
  async function returnImage() {
    if (!generated || generated.placeholder || busy || studioBusy) return;
    setBusy(true); setError("");
    try {
      const assets = await window.gravity.assets.list() as Asset[];
      const asset = assets.find(item => (generated.assetId ? item.id === generated.assetId : item.filePath === generated.filePath) && item.filePath && !item.deletedAt && ["image", "screenshot"].includes(item.type) && !(item.tags ?? []).includes(PLACEHOLDER_TAG));
      if (!asset) throw new Error("生成图片暂时无法读取，请在素材库确认后重试。");
      await onReturn(asset);
    } catch (err) { setError(err instanceof Error ? err.message : "图片回填失败，请重试。"); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4" aria-label="为文案补充图片">
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-4"><div><strong>{purpose === "cover" ? "根据封面构思生成封面" : "为正文素材位置生成图片"}</strong><p className="mt-1 text-sm text-muted-foreground">{variant.title} · {label}</p></div><div className="flex gap-2"><Button variant="outline" disabled={busy || studioBusy} onClick={onCancel}>返回文案</Button><Button disabled={!generated || generated.placeholder || busy || studioBusy} onClick={() => void returnImage()}>{busy ? "正在补入图片…" : purpose === "cover" ? "返回文案并设为封面" : "返回文案并插入图片"}</Button></div></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <StudioPanel kind="image" memoryKey={`material:${task.id}:${variant.id}:${purpose}:${label}`} tasks={[task]} sourceVariantId={variant.id} sourceVariant={variant} imagePurpose={purpose} materialLabel={purpose === "cover" ? undefined : label} onClose={onCancel} onGenerated={setGenerated} onGenerationStart={() => setGenerated(undefined)} onBusyChange={setStudioBusy} />
  </section>;
}
