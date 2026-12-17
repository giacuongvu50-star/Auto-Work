import { useEffect, useRef, useState } from "react";
import type { Asset } from "@gravity/core";
import { Check, FolderOpen, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PLACEHOLDER_TAG, fileUrl } from "@/lib/fileUrl";

function usableImage(asset: Asset) {
  return (asset.type === "image" || asset.type === "screenshot") && !!asset.filePath && !asset.deletedAt && !(asset.tags ?? []).includes(PLACEHOLDER_TAG);
}

export default function ZhihuImagePicker({ label, onSelect, onClose, onCreate, purpose = "body", selectedAssetId, usedImages = [] }: {
  selectedAssetId?: string;
  usedImages?: { assetId: string; label: string }[];
  purpose?: "body" | "cover"; label: string; onSelect: (asset: Asset) => void; onClose: () => void; onCreate?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [retrySource, setRetrySource] = useState<"library" | "file">("library");
  useEffect(() => {
    mounted.current = true;
    const element = dialog.current;
    element?.showModal();
    return () => { mounted.current = false; element?.close(); };
  }, []);
  async function load() {
    setLoading(true); setError(""); setRetrySource("library");
    try {
      const rows = await window.gravity.assets.list() as Asset[];
      if (mounted.current) setAssets(rows.filter(usableImage));
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : "素材库读取失败，请重试。");
    } finally { if (mounted.current) setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function importFile() {
    if (importing) return;
    setImporting(true); setError(""); setRetrySource("file");
    try {
      const before = await window.gravity.assets.list() as Asset[];
      const rows = await window.gravity.assets.addFile({ single: true }) as Asset[];
      if (!mounted.current) return;
      const added = rows.find(asset => usableImage(asset) && !before.some(old => old.id === asset.id));
      if (added) onSelect(added);
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : "图片导入失败，请重试。");
    } finally { if (mounted.current) setImporting(false); }
  }
  const shown = assets.filter(asset => [asset.title, ...(asset.tags ?? [])].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <dialog ref={dialog} aria-label={`为${label}选择图片`} className="m-auto w-[min(720px,calc(100vw-32px))] max-h-[85vh] overflow-auto rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50"
    onCancel={event => { if (importing) event.preventDefault(); else onClose(); }}
    onClick={event => { if (!importing && event.target === event.currentTarget) onClose(); }}>
    <div className="space-y-4 p-5">
      <header className="flex items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">{purpose === "cover" ? "选择文章封面" : "选择正文配图"}</h2><p className="mt-1 text-sm text-muted-foreground">{purpose === "cover" ? "独立封面，不会插入正文" : `素材位置：${label}`}</p></div><Button variant="ghost" size="icon" aria-label="关闭选图" disabled={importing} onClick={onClose}><X className="size-4" /></Button></header>
      <div className="flex flex-wrap items-center gap-3"><Input autoFocus aria-label="搜索素材库图片" placeholder="搜索图片名称或标签" value={query} disabled={importing} onChange={event => setQuery(event.target.value)} className="min-w-40 flex-1" /><Button variant="outline" disabled={importing} onClick={() => void importFile()}><FolderOpen className="mr-2 size-4" />{importing ? "导入中…" : "从电脑导入"}</Button></div>
      <p className="text-xs text-muted-foreground">素材库图片 · 包含已导入图片、截图和生成图片，点击即可使用。</p>
      {onCreate && <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"><p className="text-sm text-muted-foreground">还没有合适的配图？为这个素材位置生成一张。</p><Button variant="outline" disabled={importing} onClick={onCreate}>去图片创作</Button></div>}
      {error && <div role="alert" className="text-sm text-destructive">{error}{!loading && <Button variant="link" size="sm" onClick={() => void (retrySource === "library" ? load() : importFile())} disabled={importing}>{retrySource === "library" ? "重新读取素材库" : "重新导入图片"}</Button>}</div>}
      {loading ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">正在读取素材库图片…</p> : shown.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{shown.map(asset => {
        const current=asset.id===selectedAssetId;
        const positions=usedImages.filter(item=>item.assetId===asset.id).map(item=>item.label);
        const used=current || positions.length>0;
        const selectionLabel=current ? "当前已选" : `已选 · ${positions.join("、")}`;
        return <button key={asset.id} type="button" disabled={importing} aria-label={`使用图片：${asset.title}`} aria-pressed={current} title={used ? `${asset.title} · ${selectionLabel}` : asset.title} onClick={() => onSelect(asset)} className={`relative overflow-hidden rounded-lg border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${used ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary"}`}>
          <img src={fileUrl(asset.filePath!)} alt="" loading="lazy" className="aspect-[4/3] w-full bg-muted object-contain" />
          {used && <span data-testid={`image-used-${asset.id}`} className="absolute left-2 top-2 flex max-w-[calc(100%-16px)] items-center gap-1 rounded-md bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground shadow-sm"><Check aria-hidden="true" className="size-4 shrink-0"/><span className="truncate">{selectionLabel}</span></span>}
          <span className="block truncate px-3 py-2 text-sm" title={asset.title}>{asset.title}</span>
        </button>;
      })}</div> : !error && <p className="py-8 text-center text-sm text-muted-foreground">{query.trim() ? "没有匹配的图片，请修改搜索词。" : "素材库暂无可用图片，可从电脑导入。"}</p>}
    </div>
  </dialog>;
}
