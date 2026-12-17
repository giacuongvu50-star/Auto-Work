import { useCallback, useEffect, useRef, useState } from "react";
import { confirmDialog } from "@/lib/uiDialog";
import { createPortal } from "react-dom";
import type { Asset } from "@gravity/core";
import { ASSET_TRASH_DAYS, ASSET_TRASH_MS, ASSET_TYPE_LABELS } from "@gravity/core";
import { Check, FileText, ImageOff, Video, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fileUrl, PLACEHOLDER_TAG } from "@/lib/fileUrl";
import OpenInPlayer from "../generation/OpenInPlayer";
import "./TrashGallery.css";

function daysLeft(asset: Asset) {
  return asset.deletedAt == null ? null : Math.max(0, Math.ceil((asset.deletedAt + ASSET_TRASH_MS - Date.now()) / 86_400_000));
}

export function AssetGalleryImage({ asset, full = false }: { asset: Asset; full?: boolean }) {
  const [failed, setFailed] = useState(false);
  const image = asset.type === "image" || asset.type === "screenshot";
  const placeholder = asset.tags.includes(PLACEHOLDER_TAG);
  if (image && asset.filePath && !placeholder && !failed) {
    return <img src={fileUrl(asset.filePath)} alt={asset.title} data-testid={`media-preview-${asset.id}`} loading={full ? "eager" : "lazy"} onError={() => setFailed(true)} />;
  }
  const Icon = image ? ImageOff : asset.type === "video" ? Video : FileText;
  return <div className="gravity-trash-fallback"><Icon size={32} /><span>{placeholder ? "占位素材" : image ? "图片无法预览" : ASSET_TYPE_LABELS[asset.type]}</span>{!image && <strong>{asset.title}</strong>}</div>;
}

function TrashDetail({ asset, busy, close, operate, error }: {
  asset: Asset; busy: boolean; close: () => void; error: string;
  operate: (kind: "restore" | "purge", ids: string[]) => Promise<void>;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
      if (event.key === "Tab") {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], [tabindex="0"]') ?? []);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener("keydown", keydown);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", keydown); document.body.style.overflow = overflow; previous?.focus(); };
  }, [close]);
  const days = daysLeft(asset);
  return createPortal(<div className="gravity-trash-overlay" onClick={close}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="gravity-trash-detail-title" className="gravity-trash-detail" onClick={event => event.stopPropagation()}>
      <header><div><h2 id="gravity-trash-detail-title">{asset.title}</h2><p>{ASSET_TYPE_LABELS[asset.type]}{days !== null && ` · 剩余 ${days} 天`}</p></div><Button variant="ghost" size="icon" aria-label="关闭预览" onClick={close}><X /></Button></header>
      <div className="gravity-trash-detail-media"><AssetGalleryImage key={asset.id} asset={asset} full />
        {asset.type === "video" && asset.filePath && !asset.tags.includes(PLACEHOLDER_TAG) && <OpenInPlayer filePath={asset.filePath} />}
        {asset.body && <p className="gravity-trash-detail-body">{asset.body}</p>}
      </div>
      {error && <p role="alert" className="gravity-trash-error">{error}</p>}
      <footer><Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => void operate("purge", [asset.id])}>永久删除</Button><Button disabled={busy} onClick={() => void operate("restore", [asset.id])}>恢复</Button></footer>
    </div>
  </div>, document.querySelector(".gravity-app-shell") ?? document.body);
}

export default function TrashGallery({ onCount, query = "" }: { onCount?: (count: number) => void; query?: string }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const close = useCallback(() => setPreview(null), []);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.gravity.assets.trash() as Asset[];
      setAssets(list); onCount?.(list.length); setError("");
      setSelected(ids => ids.filter(id => list.some(asset => asset.id === id)));
    } catch (e) { setError(e instanceof Error ? e.message : "回收站读取失败，请重试。"); }
    finally { setLoading(false); }
  }, [onCount]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setSelected([]); close(); }, [query, close]);
  const shown = assets.filter(asset => [asset.title, asset.body, ...asset.tags].filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const allSelected = shown.length > 0 && shown.every(asset => selected.includes(asset.id));
  const active = assets.find(asset => asset.id === preview);
  async function operate(kind: "restore" | "purge", ids: string[], clear = false) {
    if (lock.current || !ids.length) return;
    const targets = assets.filter(asset => ids.includes(asset.id));
    if (!targets.length) return;
    if (kind === "purge" && !(await confirmDialog(clear
      ? `清空回收站中的全部 ${targets.length} 项素材？\n包括搜索结果之外的素材。此操作不可撤销，文件也会从磁盘删除。`
      : `永久删除${targets.length === 1 ? `「${targets[0].title}」` : `选中的 ${targets.length} 项素材`}？\n此操作不可撤销，文件也会从磁盘删除。`))) return;
    lock.current = true; setBusy(true); setError(""); setMessage("");
    const succeeded = new Set<string>();
    const failures: string[] = [];
    try {
      for (const asset of targets) {
        try { await window.gravity.assets[kind](asset.id); succeeded.add(asset.id); }
        catch (e) { failures.push(`${asset.title}：${e instanceof Error ? e.message : "操作失败"}`); }
      }
      const remaining = assets.filter(asset => !succeeded.has(asset.id));
      setAssets(remaining); onCount?.(remaining.length);
      setSelected(ids => ids.filter(id => !succeeded.has(id)));
      setPreview(id => id && succeeded.has(id) ? null : id);
      if (succeeded.size) setMessage(`已${kind === "restore" ? "恢复" : "永久删除"} ${succeeded.size} 项素材。`);
      if (failures.length) setError(`${failures.length} 项操作失败，可重试。${failures.join("；")}`);
    } finally { lock.current = false; setBusy(false); }
  }
  return <section className="gravity-trash-gallery" aria-label="回收站相册">
    <div className="gravity-trash-heading"><div><h3>最近删除</h3><p>{loading ? "正在读取…" : query.trim() ? `${shown.length} 个搜索结果 · 共 ${assets.length} 个项目` : `${assets.length} 个项目`}</p></div>
      <Button variant="outline" disabled={busy || loading || !assets.length} onClick={() => { setSelecting(value => !value); setSelected([]); }}>{selecting ? "完成" : "选择"}</Button>
    </div>
    {selecting && <div className="gravity-trash-selection">
      <label><input type="checkbox" aria-label="全选当前结果" checked={allSelected} disabled={busy || !shown.length} onChange={() => setSelected(allSelected ? [] : shown.map(asset => asset.id))} />全选当前结果</label><span>已选 {selected.length} 项</span>
      <Button size="sm" variant="outline" disabled={busy || !selected.length} onClick={() => void operate("restore", selected)}>恢复所选</Button>
      <Button size="sm" variant="ghost" className="text-destructive" disabled={busy || !selected.length} onClick={() => void operate("purge", selected)}>永久删除所选</Button>
      <Button size="sm" variant="ghost" className="text-destructive" disabled={busy || !assets.length} onClick={() => void operate("purge", assets.map(asset => asset.id), true)}>清空回收站</Button>
    </div>}
    {busy && <p role="status">正在处理，请稍候…</p>}
    {message && <p role="status">{message}</p>}
    {error && <div role="alert" className="gravity-trash-error">{error}{!assets.length && <Button variant="outline" size="sm" onClick={() => void load()}>重新读取</Button>}</div>}
    <div className="gravity-trash-grid">{shown.map(asset => {
      const checked = selected.includes(asset.id);
      const days = daysLeft(asset);
      return <button key={asset.id} type="button" className="gravity-trash-tile" aria-label={`${selecting ? "选择" : "预览"} ${asset.title}`} aria-pressed={selecting ? checked : undefined} disabled={busy} onClick={() => {
        if (selecting) setSelected(ids => ids.includes(asset.id) ? ids.filter(id => id !== asset.id) : [...ids, asset.id]);
        else setPreview(asset.id);
      }}><AssetGalleryImage asset={asset} />{days !== null && <span className="gravity-trash-days">{days}天</span>}{selecting && <span className="gravity-trash-check" aria-hidden="true">{checked && <Check size={17} />}</span>}</button>;
    })}</div>
    {!loading && !shown.length && !error && <p className="gravity-trash-empty">{query.trim() && assets.length ? "回收站中没有匹配的素材，请调整搜索词。" : "回收站是空的。"}</p>}
    <p className="gravity-trash-retention">删除的素材保留 {ASSET_TRASH_DAYS} 天，到期后自动清除。</p>
    {active && <TrashDetail asset={active} busy={busy} close={close} operate={operate} error={error} />}
  </section>;
}
