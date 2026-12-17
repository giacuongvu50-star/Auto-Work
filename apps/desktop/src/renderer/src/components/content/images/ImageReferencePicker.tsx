import { useRef, useState, useEffect } from "react";
import { ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ImageReference { id: string; name: string; preview: string }

export default function ImageReferencePicker({ value, onChange, disabled }: {
  value?: ImageReference; onChange: (value?: ImageReference) => void; disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function pick() {
    setBusy(true); setError("");
    try {
      const result = await window.gravity.image.pickReference();
      if (!mounted.current) { if (result.reference) void window.gravity.image.releaseReference(result.reference.id); return; }
      if (!result.ok) throw new Error(result.error || "参考图读取失败");
      if (result.reference) onChange(result.reference);
    } catch (err) { if (mounted.current) setError(err instanceof Error ? err.message : "参考图读取失败"); }
    finally { if (mounted.current) setBusy(false); }
  }
  return <section className="rounded-xl border border-border bg-muted/30 p-4 space-y-3" aria-label="参考图（可选）">
    <div className="flex items-center gap-2"><ImagePlus size={18} aria-hidden="true"/><strong className="text-sm">参考图</strong><span className="text-xs text-muted-foreground">可选 · 人物参考</span></div>
    <p className="text-sm text-muted-foreground">不放参考图也能生成。当前支持参考人物特征；场景、动作和画风请写在图片描述中。</p>
    {value && <div className="flex gap-3 items-center"><img src={value.preview} alt="已选人物参考图" className="h-24 w-24 rounded-lg object-contain bg-background"/><span className="text-sm break-all flex-1">{value.name}</span><Button type="button" variant="ghost" size="sm" disabled={disabled || busy} aria-label="移除参考图" onClick={() => onChange(undefined)}><X size={16}/></Button></div>}
    <Button type="button" variant="outline" size="sm" disabled={disabled || busy} onClick={() => void pick()}>{busy ? "正在读取…" : value ? "替换参考图" : "选择参考图"}</Button>
    <p className="text-xs text-muted-foreground">JPG / PNG，最多 10 MB，建议单人正面照。点击生成时发送给 MiniMax；多图共用这张参考图。</p>
    <p className="sr-only" role="status">{value ? `已选择参考图：${value.name}` : "未使用参考图"}</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
