import LegacyCreativeArchive from "@/components/creative-workspace/LegacyCreativeArchive";
import { confirmDialog } from "@/lib/uiDialog";
import { normalizeReferenceSource } from "@gravity/core";
import ReferenceImport from "@/components/content/video/reference/ReferenceImport";
import { useAssetPages, useContentPages } from "@/components/content/assets/useAssetPages";
import { assetDisposition } from "@/components/publish/assetDisposition";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from 'react-dom';
import type { Asset, AssetType, CanvasNodeRecord, GeneratedContent, PlanTask } from "@gravity/core";
import { ASSET_TYPE_LABELS, CHANNEL_LABELS, createNodeId, FORMAT_LABELS } from "@gravity/core";
import { Check, Copy, FileText, FolderOpen, Globe, Image, ImagePlus, Play, Plus, Search, Trash2, Workflow, X, LayoutGrid, List, ChevronRight, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { PLACEHOLDER_TAG, fileUrl } from "@/lib/fileUrl";
import { copyTextToClipboard, formatPublishCopy } from "@/lib/formatPublishCopy";
import OpenInPlayer from "@/components/content/generation/OpenInPlayer";
import AssetPreviewModal from "@/components/content/assets/AssetPreviewModal";
import TrashAssets, { AssetGalleryImage } from "@/components/content/assets/TrashGallery";

type Tab = "real" | "generated" | "trash";
type Inspection = { key: string; asset?: Asset; content?: GeneratedContent; remove: () => Promise<void> };
type BrowseProps = { query: string; inspect: (item: Inspection | null) => void; selected: string | undefined };

function LibraryInspector({ item, close, onSendToCanvas }: { item: Inspection | null; close: () => void; onSendToCanvas?: (canvasId: string) => void }) {
  const panelRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [sendingCanvas, setSendingCanvas] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setCopied(null); setError(""); setSendingCanvas(false); }, [item?.key]);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const main = panel.closest("main");
    let frame = 0;
    const measure = () => {
      const mainBounds = main?.getBoundingClientRect();
      const bottom = Math.min(window.innerHeight, mainBounds?.bottom ?? window.innerHeight);
      const top = Math.max(panel.getBoundingClientRect().top, (mainBounds?.top ?? 0) + 24);
      panel.style.setProperty("--inspector-height", `${Math.max(240, bottom - top - 16)}px`);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    measure();
    main?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (main) observer?.observe(main);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      main?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [item?.key]);
  async function copy(text: string, key: string) {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(key);
      window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 2000);
    } else {
      setError("复制失败，请重试。");
    }
  }
  if (!item) return <aside className="gravity-library-inspector gravity-inspector-empty" aria-label="素材详情"><FileText size={24} /><h2>素材详情</h2><p>选择一份素材，查看完整内容、来源和复用操作。</p><div>图片可点击放大<br />视频可用系统播放器打开<br />文案保留所有生成方案</div></aside>;
  const { asset, content } = item;
  const reference = normalizeReferenceSource(asset?.sourceMeta);
  const localVideo = asset?.filePath && !/^[a-z][a-z0-9+.-]*:\/\//i.test(asset.filePath);
  const title = asset?.title ?? content?.variants[0]?.title ?? "未命名生成内容";
  const hasRealImage = Boolean(asset?.filePath && !asset.tags.includes(PLACEHOLDER_TAG) && (asset.type === "image" || asset.type === "screenshot"));
  const hasRealVideo = Boolean(asset?.type === "video" && localVideo && asset.filePath && !asset.tags.includes(PLACEHOLDER_TAG));
  const scriptSeed = (asset?.body ?? content?.variants[0]?.body ?? "").trim();
  const canSendToCanvas = Boolean(onSendToCanvas && (hasRealImage || hasRealVideo || scriptSeed));

  async function sendToCanvas() {
    if (!canSendToCanvas || sendingCanvas || !window.gravity?.canvas) return;
    setSendingCanvas(true);
    setError("");
    try {
      let starterNode: CanvasNodeRecord;
      if (hasRealImage && asset?.filePath) {
        starterNode = {
          id: createNodeId("image"),
          type: "ImageCard",
          position: { x: 180, y: 140 },
          data: {
            ref_type: "asset",
            ref_id: asset.id,
            snapshot: { name: title, media_url: asset.filePath, thumbnail_url: asset.filePath },
          },
        };
      } else if (hasRealVideo && asset?.filePath) {
        starterNode = {
          id: createNodeId("video"),
          type: "VideoCard",
          position: { x: 180, y: 140 },
          data: {
            ref_type: "asset",
            ref_id: asset.id,
            snapshot: { name: title, media_url: asset.filePath },
          },
        };
      } else {
        starterNode = {
          id: createNodeId("prompt"),
          type: "PromptNode",
          position: { x: 180, y: 140 },
          data: {
            snapshot: { name: title || "分镜脚本" },
            params: { prompt: scriptSeed },
            text: scriptSeed,
          },
        };
      }
      const created = await window.gravity.canvas.create({
        name: `${title.slice(0, 20)} · 画布`,
        nodes: [starterNode],
        edges: [],
      });
      onSendToCanvas?.(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送到创作画布失败，请重试。");
    } finally {
      setSendingCanvas(false);
    }
  }
  return <aside ref={panelRef} className="gravity-library-inspector" aria-label="素材详情">
    <header><span>素材详情</span><Button size="icon" variant="ghost" aria-label="关闭素材详情" onClick={close}><X /></Button></header>
    <div key={item.key} className="gravity-inspector-scroll" role="region" aria-label="素材详情内容" tabIndex={0}>
    {hasRealImage && <img className="gravity-inspector-image" src={fileUrl(asset!.filePath!)} alt={`${title}的大图`} />}
    {hasRealVideo && (
      <video
        className="gravity-inspector-image max-h-64 w-full rounded-lg bg-black"
        src={fileUrl(asset!.filePath!)}
        controls
        playsInline
        preload="metadata"
        aria-label={`${title} 视频预览`}
      />
    )}
    <h2>{title}</h2>
    {canSendToCanvas && (
      <Button size="sm" variant="outline" disabled={sendingCanvas} onClick={() => void sendToCanvas()} className="w-full justify-center">
        <Workflow className="size-3.5" />
        {sendingCanvas ? "正在打开创作画布…" : "发往创作画布继续制作"}
      </Button>
    )}
    <dl><div><dt>类型</dt><dd>{asset ? ASSET_TYPE_LABELS[asset.type] : content ? FORMAT_LABELS[content.format] : ""}</dd></div><div><dt>创建时间</dt><dd>{new Date(asset?.createdAt ?? content?.createdAt ?? 0).toLocaleString("zh-CN")}</dd></div>{asset && <div><dt>可见范围</dt><dd>{asset.profileId === null ? "所有档案共享" : "当前档案"}</dd></div>}{content && <div><dt>发布渠道</dt><dd>{CHANNEL_LABELS[content.channel]}</dd></div>}</dl>
    {asset?.type === "video" && localVideo && asset.filePath && !asset.tags.includes(PLACEHOLDER_TAG) && <OpenInPlayer filePath={asset.filePath} />}
    {reference && <section className="space-y-2"><h3 className="gravity-content-subtitle">参考来源</h3>{reference.authorName && <p className="text-sm">作者：{reference.authorName}</p>}<a className="text-sm text-primary underline underline-offset-4" href={reference.platformUrl} target="_blank" rel="noopener noreferrer">打开原文（浏览器）</a><p className="text-xs text-muted-foreground">已保存参考信息，视频保留在原平台。</p></section>}
    {asset?.type === "video" && asset.filePath && !localVideo && !reference && <p className="text-sm text-muted-foreground">这条旧参考没有可用的本地视频或原文链接，请从收藏重新导入。</p>}
    {asset?.body && <section><div className="gravity-inspector-section-title"><h3>完整内容</h3><Button size="sm" variant="ghost" onClick={() => void copy(asset.body ?? "", "asset")}><Copy />{copied === "asset" ? "已复制" : "复制"}</Button></div><p className="selectable whitespace-pre-wrap">{asset.body}</p></section>}
    {content?.variants.map((variant, index) => <section key={variant.id}><div className="gravity-inspector-section-title"><h3>方案 {index + 1}</h3><Button size="sm" variant="ghost" onClick={() => void copy(formatPublishCopy({ title: variant.title, body: variant.body, hashtags: variant.hashtags }), variant.id)}>{copied === variant.id ? <Check className="text-emerald-600" /> : <Copy />}{copied === variant.id ? "已复制" : "复制"}</Button></div>{variant.title && <h4>{variant.title}</h4>}<p className="selectable whitespace-pre-wrap">{variant.body}</p><div className="gravity-inspector-tags">{variant.hashtags.map((tag,i) => <Badge key={i} variant="secondary">{tag}</Badge>)}</div></section>)}
    {asset && asset.tags.filter(tag => tag !== PLACEHOLDER_TAG && !/^(site-id:|media-job:|media-page:|variant:|poster:)/.test(tag)).length > 0 && <div className="gravity-inspector-tags">{asset.tags.filter(tag => tag !== PLACEHOLDER_TAG && !/^(site-id:|media-job:|media-page:|variant:|poster:)/.test(tag)).map((tag,i) => <Badge key={i} variant="secondary">{tag}</Badge>)}</div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <footer><Button variant="ghost" className="text-destructive" onClick={async () => { try { await item.remove(); } catch { setError("删除失败，请重试。"); } }}><Trash2 />{asset ? "移到回收站" : "删除生成内容"}</Button><small>{asset ? "删除后保留 15 天，可恢复" : "删除后不可恢复"}</small></footer>
    </div>
  </aside>;
}

const ADD_TYPES: AssetType[] = ["story", "feedback", "data", "text"];

/**
 * 素材预览:本地文件类素材(生成的图 / 视频、上传的截图)要能**直接看**,而不是甩一串路径 ——
 * 素材库的整个用途就是「看一眼,挑一个用」。(实机反馈:原先这里只有一行灰色路径。)
 *
 * 占位产物**不摆预览**:1×1 的图摆上去是个点、1KB 的桩视频播出来是黑的,看起来像界面坏了 ——
 * 明说它是占位产物,与图片创作面板里的处理一致。
 *
 * 缩略图可以**点开看大图**(`AssetPreviewModal`,2026-09-23 补上 —— 就是评审 #245 挂着的那个
 * PreviewModal,它当时被挂给视频链、一直没进 main)。就地缩略图解决「一眼扫过去」,大图解决
 * 「看清这一张」,两者都要。
 */
function MediaPreview({ asset }: { asset: Asset }) {
  /** 大图预览是否打开。状态放在这里(而不是提到页面顶部):它天然是「这一条素材」的局部状态,
   *  三个 tab 各自渲染即可,不用把回调一层层往下传。 */
  const [open, setOpen] = useState(false);

  if (!asset.filePath) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(asset.filePath)) return <p className="text-xs text-muted-foreground">网页参考，请在详情中查看来源。</p>;

  if (asset.tags.includes(PLACEHOLDER_TAG)) {
    return (
      <div
        data-testid={`media-placeholder-${asset.id}`}
        className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border/80 bg-muted/30 px-3 py-3 text-center text-xs text-muted-foreground"
      >
        <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-600 dark:text-indigo-300">
          本地 Mock 占位产物
        </span>
        <span className="line-clamp-2 leading-relaxed">
          未配置云端生图/视频密钥，文件与记录已保存。
        </span>
      </div>
    );
  }

  const src = fileUrl(asset.filePath);
  // 上传的截图也是图片(assets.addFile 存的就是 type="screenshot"),同样要能看
  if (asset.type === "image" || asset.type === "screenshot") {
    return (
      <>
        {/* 缩略图本身就是「点开看大图」的入口 —— 别让人为了看清一张图去翻 userData 目录 */}
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="点开看大图"
          data-testid={`media-open-${asset.id}`}
          className="mt-1.5 block cursor-zoom-in"
        >
          <img
            src={src}
            alt={asset.title}
            loading="lazy"
            data-testid={`media-preview-${asset.id}`}
            className="max-h-44 rounded border border-border object-contain"
          />
        </button>
        {open && <AssetPreviewModal asset={asset} onClose={() => setOpen(false)} />}
      </>
    );
  }
  if (asset.type === "video") {
    // 视频**不内嵌播放**:Electron 的 Chromium 不含 H.264 解码,平台给的成片就是 H.264 mp4,
    // 摆个 <video> 出来只会黑屏 + onError。优先展示已抽取的首帧封面 + 「用系统播放器打开」。
    const posterTag = asset.tags.find((t) => t.startsWith("poster:"));
    const posterPath = posterTag ? posterTag.slice("poster:".length) : null;
    return (
      <div className="flex w-full flex-col items-center gap-2" data-testid={`media-preview-${asset.id}`}>
        {posterPath && (
          <img
            src={fileUrl(posterPath)}
            alt={asset.title}
            loading="lazy"
            className="max-h-36 w-full rounded-lg object-cover"
          />
        )}
        <OpenInPlayer filePath={asset.filePath} />
      </div>
    );
  }
  // 其余类型(理论上没有本地文件)保留路径文本,免得素材变成一条看不见的记录
  return <div className="mt-1.5 break-all text-[11px] text-muted-foreground">{asset.tags.includes("导入文档") ? "文档原件已保存 · 选择素材查看文字" : asset.filePath}</div>;
}

function AssetCover({ asset }: { asset: Asset }) {
  if (asset.filePath) return <div className={`gravity-asset-cover gravity-asset-cover-${asset.type}`}><MediaPreview asset={asset} /></div>;
  const Icon = asset.type === "video" ? Play : asset.type === "image" || asset.type === "screenshot" ? Image : FileText;
  return <div className={`gravity-asset-cover gravity-asset-cover-${asset.type}`}><Icon size={36} /><span>{ASSET_TYPE_LABELS[asset.type]}</span>{asset.body && <p>{asset.body.slice(0, 100)}</p>}</div>;
}

function RealImageTile({ asset, selected, inspect, selecting, toggle, disabled }: { asset: Asset; selected: boolean; inspect: () => void; selecting: boolean; toggle: () => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="gravity-trash-tile" disabled={disabled} aria-label={`${selecting ? '选择' : '预览'} ${asset.title}`} aria-pressed={selected} title={asset.title} data-testid={`media-open-${asset.id}`} onClick={() => { if (selecting) toggle(); else { inspect(); setOpen(true); } }}>
      <AssetGalleryImage asset={asset} />
      {selecting && <span className="gravity-trash-check" aria-hidden="true">{selected && <Check size={17} />}</span>}
      {asset.profileId === null && <span className="pointer-events-none absolute left-1 top-1 flex items-center gap-1 rounded bg-black/60 px-1.5 py-1 text-[10px] text-white"><Globe size={12} />共享</span>}
    </button>
    {open && createPortal(<AssetPreviewModal asset={asset} onClose={() => setOpen(false)} />, document.querySelector('.gravity-app-shell') ?? document.body)}
  </>;
}

function RealAssets({ query, addRequest, inspect, selected, onOpenAccounts, view }: BrowseProps & { addRequest: number; onOpenAccounts?: () => void; view: 'grid' | 'list' }) {
  const [filter, setFilter] = useState("all");
  useEffect(() => { inspect(null); }, [filter, inspect]);
  const [adding, setAdding] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteMessage, setDeleteMessage] = useState("");
  const deleteLock = useRef(false), selectionEpoch = useRef(0), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { selectionEpoch.current++; setSelecting(false); setSelectedPhotos([]); setDeleteError(""); setDeleteMessage(""); }, [filter, query, view]);
  useEffect(() => { if (addRequest) setAdding(true); }, [addRequest]);
  const {assets,total,loading,error,cursor,load,loadMore} = useAssetPages("real",query,filter);

  const [type, setType] = useState<AssetType>("story");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [shared, setShared] = useState(false);
  const shown = assets.filter(asset => (filter === "all" || (filter === "image" ? ["image", "screenshot"].includes(asset.type) : filter === "video" ? asset.type === "video" : !["image", "screenshot", "video"].includes(asset.type))) && [asset.title, asset.body, ...asset.tags].filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const photos = view === 'grid' ? shown.filter(asset => ['image', 'screenshot'].includes(asset.type) && asset.filePath && !asset.tags.includes(PLACEHOLDER_TAG) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(asset.filePath)) : [];
  const photoIds = new Set(photos.map(asset => asset.id));
  const cards = shown.filter(asset => !photoIds.has(asset.id));

  const latestLoad = useRef(load); latestLoad.current = load;

  async function deletePhotos() {
    if (deleteLock.current || !selectedPhotos.length) return;
    const ids = [...selectedPhotos], epoch = selectionEpoch.current;
    if (!(await confirmDialog(`将选中的 ${ids.length} 张图片移到回收站？删除后保留 15 天，可恢复。`))) return;
    if (deleteLock.current) return;
    deleteLock.current = true;
    setDeleting(true); setDeleteError(""); setDeleteMessage("");
    try {
      const results = await Promise.allSettled(ids.map(async id => window.gravity.assets.remove(id)));
      if (!mounted.current) return;
      const failed = ids.filter((_, index) => results[index].status === "rejected");
      if (epoch === selectionEpoch.current) {
        setSelectedPhotos(failed);
        if (failed.length) setDeleteError(`${failed.length} 张图片未能移到回收站，请重试。`);
        else setSelecting(false);
        if (ids.length > failed.length) setDeleteMessage(`已将 ${ids.length - failed.length} 张图片移到回收站。`);
        inspect(null);
      }
      await latestLoad.current();
    } finally {
      deleteLock.current = false;
      if (mounted.current) setDeleting(false);
    }
  }

  const [exportingBatch, setExportingBatch] = useState(false);

  async function exportSelectedPhotos() {
    if (exportingBatch || deleting || !selectedPhotos.length) return;
    const exportFn = window.gravity.assets.exportBatch;
    if (!exportFn) return;
    setExportingBatch(true);
    setDeleteError("");
    setDeleteMessage("");
    try {
      const res = await exportFn([...selectedPhotos]);
      if (!mounted.current || res.canceled) return;
      if (res.exportedCount > 0) {
        setDeleteMessage(
          `已导出 ${res.exportedCount} 个素材到文件夹：${res.directory ?? ""}${res.skippedCount > 0 ? `（跳过 ${res.skippedCount} 个无本地文件项）` : ""}`,
        );
      } else {
        setDeleteError("选中的素材暂无可导出的本地文件。");
      }
    } catch (err) {
      if (mounted.current) setDeleteError(err instanceof Error ? err.message : "批量导出失败，请重试。");
    } finally {
      if (mounted.current) setExportingBatch(false);
    }
  }

  async function add() {
    if (!title.trim()) return;
    await window.gravity.assets.add({ type, title, body: body || undefined, shared });
    setTitle("");
    setBody("");
    setShared(false); // 不重置会让本次会话后续每条素材都静默变成跨档案共享(审查 #115 🟠 #7)
    await load();
  }

  const [fileBusy, setFileBusy] = useState(false);
  const [fileError, setFileError] = useState("");
  const [documentResults, setDocumentResults] = useState<{ name: string; id?: string; warnings?: string[]; error?: string }[]>([]);
  async function addFiles(documents = false) {
    if (fileBusy) return;
    setFileBusy(true); setFileError(""); setDocumentResults([]);
    try {
      if (documents) setDocumentResults(await window.gravity.assets.importDocuments());
      else await window.gravity.assets.addFile();
      await load();
    } catch (error) { setFileError(error instanceof Error ? error.message : "导入失败，请重试。"); }
    finally { setFileBusy(false); }
  }

  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [dropNotice, setDropNotice] = useState("");

  async function handleDropFiles(files: FileList) {
    if (fileBusy || !files.length) return;
    const importPaths = window.gravity?.assets?.importPaths;
    if (!importPaths) return;
    const resolvePath =
      window.gravity?.assets?.getPathForFile ??
      window.gravity?.canvas?.getPathForFile;
    const paths = Array.from(files)
      .map((f) => resolvePath?.(f) || (f as File & { path?: string }).path || "")
      .filter((p) => p.length > 0);
    if (!paths.length) {
      setFileError("未能读取拖入的本地文件路径，请改用「添加图片素材」按钮。");
      return;
    }
    setFileBusy(true);
    setFileError("");
    setDropNotice("");
    try {
      const res = await importPaths(paths);
      if (res.imported > 0) {
        setDropNotice(
          res.skipped > 0
            ? `已拖入导入 ${res.imported} 项素材，跳过 ${res.skipped} 个不支持或无效的文件。`
            : `已成功导入 ${res.imported} 项本地素材。`,
        );
        await load();
      } else {
        setFileError("未导入任何文件：仅支持 PNG / JPG / WebP / GIF 图片与 MP4 / MOV / WebM 视频。");
      }
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "拖拽导入失败，请重试。");
    } finally {
      setFileBusy(false);
    }
  }

  async function remove(id: string) {
    await window.gravity.assets.remove(id);
    inspect(null);
    await load();
  }

  return (
    <div
      className={cn(
        "space-y-4 rounded-xl transition-colors",
        dragActive && "ring-2 ring-primary ring-offset-2 bg-accent/30 p-2",
      )}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!dragActive) setDragActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          setDragActive(false);
          void handleDropFiles(e.dataTransfer.files);
        }
      }}
    >
      {dragActive && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary bg-primary/10 px-4 py-3 text-sm font-medium text-primary"
        >
          <ImagePlus className="size-4" />
          松开鼠标，直接导入本地图片或视频到「真实素材」
        </div>
      )}
      <div className="gravity-library-toolbar"><Segmented ariaLabel="真实素材分类" value={filter} onChange={setFilter} options={[{key:"all",label:"全部素材"},{key:"image",label:"图片"},{key:"document",label:"文字与资料"},{key:"video",label:"视频"}]} /><span className="text-xs text-muted-foreground">{total} 项素材 · 支持直接拖拽图片/视频入库</span></div>
      {dropNotice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{dropNotice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}<Button variant="ghost" size="sm" onClick={() => void load()}>重试</Button></p>}
      <div className="gravity-asset-add-row"><details className="gravity-asset-add" open={adding} onToggle={event => setAdding(event.currentTarget.open)}><summary>添加真实素材 · 文档、图片与参考内容</summary><Card>
        <CardHeader>
          <CardTitle>添加真实素材</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {ADD_TYPES.map((tp) => (
              <button
                key={tp}
                onClick={() => setType(tp)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs",
                  type === tp
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
                )}
              >
                {ASSET_TYPE_LABELS[tp]}
              </button>
            ))}
          </div>
          <Input aria-label="素材标题" placeholder="标题(如:用户张三的好评 / 上线首日数据)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea
            rows={3}
            aria-label="素材内容"
            placeholder="内容原文(生成内容时会被忠实引用,越具体越好)"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            设为通用素材(跨档案共享)
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void add()} disabled={!title.trim()}>
              <Plus /> 添加
            </Button>
            <Button size="sm" variant="outline" disabled={fileBusy} onClick={() => void addFiles()}>
              <ImagePlus /> 添加图片素材
            </Button>
            <Button size="sm" variant="outline" disabled={fileBusy} onClick={() => void addFiles(true)}>
              <FileText /> 导入文档
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
              <Globe /> 拉取参考
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">支持 PPTX、DOCX、PDF、TXT、Markdown，每个最多 30 MB、每次最多 10 个。旧版 PPT/DOC 请先另存为新版格式。文档保留原文件并提取文字，暂不识别图片内容。</p>
          {fileBusy && <p role="status" className="text-sm">正在导入素材，请稍候…</p>}
          {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}
          {documentResults.length > 0 && <div role="status" className="space-y-2 text-sm">
            <p>已导入 {documentResults.filter(result => result.id).length} 个文档{documentResults.some(result => result.error) ? `，${documentResults.filter(result => result.error).length} 个失败` : ""}。选择素材可查看提取文字。</p>
            {documentResults.map((result, index) => <div key={index} className={result.error ? "text-destructive" : "text-muted-foreground"}>
              <strong>{result.name}</strong>：{result.error ?? "已保存"}
              {result.warnings?.map((warning, i) => <p key={i}>{warning}</p>)}
            </div>)}
          </div>}
          <p className="text-xs text-muted-foreground">
            真实素材(截图、用户反馈、真实故事、数据)是内容可信度的根本 —— AI 只组织,不编造。
          </p>
        </CardContent>
      </Card></details>

      {photos.length > 0 && <div className="gravity-asset-bulk-actions"><Button size="sm" variant="outline" disabled={deleting || exportingBatch} onClick={() => { setSelecting(!selecting); setSelectedPhotos([]); setDeleteError(""); setDeleteMessage(""); }}>{selecting ? "取消选择" : "批量选择"}</Button>{selecting && <><span role="status">已选 {selectedPhotos.length} 张</span><Button size="sm" variant="outline" disabled={deleting || exportingBatch || !selectedPhotos.length} onClick={() => void exportSelectedPhotos()}>{exportingBatch ? "正在导出…" : "批量导出到文件夹"}</Button><Button size="sm" variant="outline" disabled={deleting || exportingBatch || !selectedPhotos.length} onClick={() => void deletePhotos()}>{deleting ? "正在移入…" : "移到回收站"}</Button></>}</div>}
      </div>
      {deleteError && <p role="alert">{deleteError}</p>}
      {deleteMessage && <p role="status">{deleteMessage}</p>}
      {importing && <ReferenceImport onImported={load} onClose={() => setImporting(false)} onOpenAccounts={onOpenAccounts} />}
      {loading && <p role="status" className="text-sm text-muted-foreground">正在读取素材…</p>}
      {photos.length > 0 && <section className="gravity-trash-gallery" aria-label="真实素材相册"><div className="gravity-trash-grid">
        {photos.map(asset => <RealImageTile key={asset.id} asset={asset} selected={selecting ? selectedPhotos.includes(asset.id) : selected === asset.id} selecting={selecting} disabled={deleting} toggle={() => setSelectedPhotos(ids => ids.includes(asset.id) ? ids.filter(id => id !== asset.id) : [...ids, asset.id])} inspect={() => inspect({ key: asset.id, asset, remove: () => remove(asset.id) })} />)}
      </div></section>}
      {(cards.length > 0 || shown.length === 0) && <div className="gravity-asset-gallery">
        {cards.map((a) => {
          // profileId === null → 共享素材(跨档案可见);否则是当前档案私有
          // 决策 §3 段(决策 12):共享素材有专门的 badge 区分,
          // 避免用户误删「其他档案也在用的素材」
          const isShared = a.profileId === null;
          return (
            <div
              key={a.id}
              className={cn(
                "gravity-asset-tile rounded-lg border p-3",
                selected === a.id && "gravity-asset-selected",
                isShared && "border-violet-300 bg-violet-50/30",
              )}
            >
              <AssetCover asset={a} />
              <div className="gravity-asset-body"><button className="gravity-asset-select" aria-label={`查看详情：${a.title}`} aria-pressed={selected === a.id} onClick={() => inspect({key:a.id,asset:a,remove:() => remove(a.id)})}><h3>{a.title}</h3><ChevronRight size={16} /></button><div className="gravity-asset-title"><small>{new Date(a.createdAt).toLocaleDateString("zh-CN")}</small></div>
              <div className="gravity-asset-meta flex items-center gap-2">
                <Badge variant="secondary">{ASSET_TYPE_LABELS[a.type]}</Badge>
                {isShared && (
                  <Badge
                    variant="outline"
                    className="border-violet-400 text-violet-700"
                    title="共享素材:跨档案可见,删之前确认没有其他档案在用"
                  >
                    <Globe className="mr-1 size-3" /> 共享
                  </Badge>
                )}
                {/* 评审 §17 reference videos:账号下拉取的参考视频,标紫色「参考」 badge
                 * 与 #294「共享」共用 Globe 图标但 label 区分;视觉提示「来自你账号」 */}
                {a.source === "reference" && (
                  <Badge
                    variant="outline"
                    className="border-violet-400 bg-violet-100 text-violet-700"
                    title={`参考视频(来自你 ${a.channel} 账号的收藏),供 LLM 生成时参考风格`}
                  >
                    <Globe className="mr-1 size-3" /> 参考
                  </Badge>
                )}
                <div className="ml-auto flex gap-1">
                  {a.body && (
                    <Button
                      variant="ghost"
                      size="icon"
                      title="复制内容"
                      onClick={() => void navigator.clipboard.writeText(a.body ?? "")}
                    >
                      <Copy />
                    </Button>
                  )}
                  <Button variant="ghost" size="icon" title="删除" onClick={() => void remove(a.id)}>
                    <Trash2 />
                  </Button>
                </div>
              </div>
              {/* 上传的截图也走预览 —— 真实素材原先只显示标题与正文,截图进去等于看不见 */}
              {a.body && <p className="gravity-asset-excerpt selectable whitespace-pre-wrap text-sm text-muted-foreground">{a.body}</p>}
              </div>
            </div>
          );
        })}
        {shown.length === 0 && !error && !loading && (
          <div className="gravity-library-empty"><FolderOpen size={36} /><h3>{assets.length ? "没有找到匹配的素材" : "从一份真实素材开始"}</h3><p>{assets.length ? "调整分类或搜索词，找找其他素材。" : "添加图片、用户反馈、项目故事或数据，让下一篇内容有据可依。"}</p><Button variant="outline" onClick={() => setAdding(true)}><Plus /> 添加真实素材</Button></div>
        )}
      </div>}
      {cursor && <Button variant="outline" disabled={loading} onClick={() => void loadMore()}>{loading ? "正在加载…" : "加载更多素材"}</Button>}
    </div>
  );
}

function GeneratedContents({ query, inspect, selected }: BrowseProps) {

  /**
   * 生成的**图片 / 视频**产出。
   *
   * 它们落在 assets(kind="generated"),**不是** contents —— 这个页签原先只读 contents,
   * 于是图片/视频产出在素材库里**哪都看不到**:真实素材 tab 只看 kind="real",回收站只收删掉的。
   * 实机反馈(2026-09-21)「生成内容里没有三类产出」指的就是这个。
   */

  const [taskNames,setTaskNames]=useState<PlanTask[]>([]);
  const [,refreshUsage]=useState(0);
  const [sourceContents,setSourceContents]=useState<GeneratedContent[]>([]);
  useEffect(()=>{
    let active=true;
    window.gravity.creations?.tasks().then(tasks=>{if(active)setTaskNames(tasks);}).catch(()=>{});
    window.gravity.content.list().then(rows=>{if(active)setSourceContents(rows as GeneratedContent[]);}).catch(()=>{});
    const refresh=()=>refreshUsage(n=>n+1);
    window.addEventListener('gravity:workshop-memory-changed',refresh);
    return ()=>{active=false;window.removeEventListener('gravity:workshop-memory-changed',refresh);};
  },[]);
  const usedPaths=(asset:Asset)=>{const chosen:string[]=[];if(!asset.taskId)return chosen;try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(!key?.startsWith(`gravity:workshop:publish-draft:${asset.taskId}:`))continue;const saved=JSON.parse(localStorage.getItem(key)??'null');if(saved?.mediaKind==='video'){if(typeof saved.videoPath==='string')chosen.push(saved.videoPath);}else if(Array.isArray(saved?.paths))chosen.push(...saved.paths.filter((p:unknown)=>typeof p==='string'));}}catch{}return chosen;};
  function sourceLabel(asset:Asset) {
    const task=taskNames.find(item=>item.id===asset.taskId);
    const title=task?.topic??(asset.taskId?'来源任务暂不可见':'未关联任务');
    const variant=asset.tags.find(tag=>tag.startsWith('variant:'))?.slice(8);
    for(const content of sourceContents){
      if(!asset.taskId||content.taskId!==asset.taskId)continue;
      const index=variant?content.variants.findIndex(v=>v.id===variant):
        content.usedAssetIds?.includes(asset.id)&&content.variants.length===1?0:-1;
      if(index>=0)return title+' · 方案 '+(index+1);
    }
    return variant?title+' · 来源方案':title;
  }


  /** 分类筛选 —— 用户原始设计:点开「生成内容」后有四个分类(全部 / 文案 / 图片 / 视频) */
  const FILTERS = [
    { key: "all", label: "全部" },
    { key: "text", label: "文案" },
    { key: "image", label: "图片" },
    { key: "video", label: "视频" },
  ] as const;
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [copiedVariantKey, setCopiedVariantKey] = useState<string | null>(null);
  useEffect(() => { inspect(null); }, [filter, inspect]);
  const mediaPage=useAssetPages("generated",query,filter,filter!=="text");
  const textPage=useContentPages(query,filter==="all"||filter==="text");
  // Structured reports belong to the coaching and review panels, not the media gallery.
  const media = mediaPage.assets.filter(asset => !asset.tags.some(tag =>
    ["account-coach-result", "growth-insight", "growth-experiment"].includes(tag)
  ));
  const contents = textPage.contents;
  const loading=mediaPage.loading||textPage.loading, error=mediaPage.error||textPage.error;
  const load=async()=>{await Promise.all([mediaPage.load(),textPage.load()]);};


  /** 图片 / 视频产出在 assets(kind="generated"),文案产出在 contents —— 按筛选各取所需 */
  const shownMedia =
    filter === "text"
      ? []
      : filter === "image"
        ? media.filter((a) => a.type === "image")
        : filter === "video"
          ? media.filter((a) => a.type === "video")
          : media;
  const matchingMedia = shownMedia.filter(asset => [asset.title,asset.body,...asset.tags].filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const shownContents = filter === "image" || filter === "video" ? [] : contents.filter(content => content.variants.some(variant => [variant.title,variant.body,...variant.hashtags].join(" ").toLowerCase().includes(query.trim().toLowerCase())));
  /** 硬删除一条生成内容(无文件本体,直接 DELETE 即可)。
   * UI 层 confirm 兜底:误删代价是 AI 重跑,几秒钟能恢复,不需要二次确认拦截。 */
  async function remove(contentId: string) {
    const c = contents.find((x) => x.id === contentId);
    const titleHint =
      c?.variants[0]?.title || c?.variants[0]?.body.slice(0, 24) || "未命名内容";
    if (!(await confirmDialog(`删除「${titleHint}」?\n此内容是 AI 生成的,删了不会找回(可在计划看板重跑任务再生成)。`)))
      return;
    await window.gravity.content.remove(contentId);
    inspect(null);
    await load();
  }

  /** 生成素材(图片 / 视频)是软删:进回收站,15 天后清除 —— 与文案的硬删不同 */
  async function removeMedia(assetId: string) {
    const a = media.find((x) => x.id === assetId);
    if (!(await confirmDialog(`把「${a?.title ?? "这条生成素材"}」移到回收站?\n15 天后自动清除。`))) return;
    await window.gravity.assets.remove(assetId);
    inspect(null);
    await load();
  }

  return (
    <div className="space-y-3">
      <Segmented
        ariaLabel="生成内容分类"
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((f) => ({ key: f.key, label: f.label, count: undefined }))}
      />

      {loading && <p role="status" className="text-sm text-muted-foreground">正在读取生成内容…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}<Button size="sm" variant="ghost" onClick={() => void load()}>重试</Button></p>}
      <div className="gravity-generated-gallery">
      {matchingMedia.length > 0 && (
        <>
          {matchingMedia.map((a) => (
            <div key={a.id} data-testid={`generated-media-${a.id}`} className={cn("gravity-asset-tile", selected === a.id && "gravity-asset-selected")}>
              <AssetCover asset={a} /><div className="gravity-asset-body"><p className="text-xs text-muted-foreground">{assetDisposition(a,media,usedPaths(a)).replace("本次采用","发布草稿采用")}</p><p className="truncate text-xs text-muted-foreground" title={sourceLabel(a)}>{sourceLabel(a)}</p><button className="gravity-asset-select" aria-label={`查看详情：${a.title}`} aria-pressed={selected === a.id} onClick={() => inspect({key:a.id,asset:a,remove:() => removeMedia(a.id)})}><h3>{a.title}</h3><ChevronRight size={16} /></button>
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{ASSET_TYPE_LABELS[a.type]}</Badge>

                <span className="shrink-0 text-xs text-muted-foreground">
                  {new Date(a.createdAt).toLocaleDateString("zh-CN")}
                </span>
                <Button variant="ghost" size="icon" title="移到回收站" onClick={() => void removeMedia(a.id)}>
                  <Trash2 />
                </Button>
              </div>
              </div>
            </div>
          ))}
        </>
      )}
      {shownContents.map((c) => {
        return (
          <div key={c.id} className={cn("gravity-asset-tile gravity-generated-document", selected === c.id && "gravity-asset-selected")}><div className="gravity-content-cover"><FileText size={32} /><span>{CHANNEL_LABELS[c.channel]} · {FORMAT_LABELS[c.format]}</span></div><div className="gravity-asset-body"><button className="gravity-asset-select" aria-label={`查看详情：${c.variants[0]?.title || "未命名生成内容"}`} aria-pressed={selected === c.id} onClick={() => inspect({key:c.id,content:c,remove:() => remove(c.id)})}><h3>{c.variants[0]?.title || "未命名生成内容"}</h3><ChevronRight size={16} /></button>
            {/* 头部:渠道 + 格式 + 日期 + 删除(body 默认全展开) */}
            <div className="mb-2 flex items-center gap-2">
              <Badge>{CHANNEL_LABELS[c.channel]}</Badge>
              <Badge variant="outline">{FORMAT_LABELS[c.format]}</Badge>
              <span className="text-xs text-muted-foreground">
                {new Date(c.createdAt).toLocaleDateString("zh-CN")} · {c.variants.length} 方案
              </span>
              <Button
                variant="ghost"
                size="icon"
                title="删除该生成内容"
                onClick={() => void remove(c.id)}
                data-testid={`generated-remove-${c.id}`}
              >
                <Trash2 />
              </Button>
            </div>

            {/* 全部 variant 一次性铺开:不再 click-to-expand。
             * 评审 §3 段 dogfooding:内容进「素材库」就是要拿全文去复用的,
             * 折叠逼用户多点一次没意义。 */}
            <div className="gravity-generated-variants space-y-2.5">
              {c.variants.map((v, i) => (
                <div
                  key={v.id}
                  className="rounded-md border border-border bg-muted/20 p-2.5"
                  data-testid={`generated-variant-${c.id}-${i}`}
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">方案 {i + 1}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const text = formatPublishCopy({
                          title: v.title,
                          body: v.body,
                          hashtags: v.hashtags,
                        });
                        const key = `${c.id}:${v.id}`;
                        void copyTextToClipboard(text).then((ok) => {
                          if (!ok) return;
                          setCopiedVariantKey(key);
                          window.setTimeout(() => {
                            setCopiedVariantKey((cur) => (cur === key ? null : cur));
                          }, 2000);
                        });
                      }}
                    >
                      {copiedVariantKey === `${c.id}:${v.id}` ? (
                        <>
                          <Check className="text-emerald-600" /> 已复制
                        </>
                      ) : (
                        <>
                          <Copy /> 复制
                        </>
                      )}
                    </Button>
                  </div>
                  {v.title && i > 0 && <p className="selectable text-sm font-medium">{v.title}</p>}
                  <p className="selectable whitespace-pre-wrap text-sm leading-relaxed">{v.body}</p>
                  {v.hashtags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {v.hashtags.map((tag, j) => (
                        <Badge key={j} variant="secondary" className="text-[10px]">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div></div>
          </div>
        );
      })}</div>
      {(mediaPage.cursor||textPage.cursor) && <Button variant="outline" disabled={loading} onClick={()=>void Promise.all([mediaPage.loadMore(),textPage.loadMore()])}>{loading?"正在加载…":"加载更多生成内容"}</Button>}
      {matchingMedia.length === 0 && shownContents.length === 0 && !loading && !error && (
        <p className="pt-6 text-center text-sm text-muted-foreground">
          {query.trim() ? "没有找到匹配的生成内容，请调整搜索词。" : filter === "all" ? "暂无新的生成内容。可以从工作台选择写文案、生成图片、生成视频或视频脚本开始。" : "这一类还没有产出。"}
        </p>
      )}
    </div>
  );
}

export default function AssetLibrary({ workspaceId = "local", onOpenAccounts, onSendToCanvas }: { workspaceId?: string; onOpenAccounts?: () => void; onSendToCanvas?: (canvasId: string) => void } = {}) {
  return <WorkspaceAssetLibrary key={workspaceId} workspaceId={workspaceId} onOpenAccounts={onOpenAccounts} onSendToCanvas={onSendToCanvas} />;
}

function WorkspaceAssetLibrary({ workspaceId, onOpenAccounts, onSendToCanvas }: { workspaceId: string; onOpenAccounts?: () => void; onSendToCanvas?: (canvasId: string) => void }) {
  const [tab, setTab] = useState<Tab>("real");
  const [query, setQuery] = useState("");
  const [addRequest, setAddRequest] = useState(0);
  const [trashCount, setTrashCount] = useState(0);
  const [inspection, inspect] = useState<Inspection | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");
  const close = useCallback(() => inspect(null), []);
  const sources = [{key:"real",label:"真实素材",icon:FolderOpen,description:"图片、故事与资料"},{key:"generated",label:"生成内容",icon:Sparkles,description:"文案、图片与视频"},{key:"trash",label:"回收站",icon:Trash2,description:"删除后保留 15 天"}] as const;
  const current = sources.find(source => source.key === tab)!;
  return <div className="gravity-content-page gravity-assets-page gravity-library-manager mx-auto max-w-[1640px] px-6 py-6" data-view={view}>
    <div className="gravity-library-appbar"><div><h1>素材库</h1><p>收集真实素材，整理创作产出。</p></div><Button onClick={() => {setTab("real");close();setQuery("");setAddRequest(value => value + 1);}}><Plus /> 添加素材</Button></div>
    <div className={cn("gravity-library-workspace", (tab === "trash" || !inspection) && "gravity-library-trash-view")}>
      <nav className="gravity-library-rail" aria-label="素材来源"><span className="gravity-library-rail-caption">我的素材</span>{sources.map(source => <button key={source.key} aria-pressed={tab === source.key} onClick={() => {setTab(source.key);setQuery("");close();}}><source.icon size={19} /><span><strong>{source.label}{source.key === "trash" && trashCount > 0 && <small>{trashCount}</small>}</strong><small>{source.description}</small></span></button>)}<div className="gravity-library-rail-note"><Globe size={16} /><p>带「共享」标记的素材可用于多个档案。</p></div></nav>
      <main className="gravity-library-browser"><header className="gravity-library-browser-header"><h2>{current.label}</h2>{tab !== "trash" && <div className="gravity-library-view-toggle" aria-label="浏览方式"><button aria-label="网格视图" aria-pressed={view === "grid"} onClick={() => setView("grid")}><LayoutGrid size={17} /></button><button aria-label="列表视图" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={17} /></button></div>}</header><label className="gravity-library-search"><Search size={17} /><Input aria-label="搜索素材" placeholder="搜索素材名称或内容" value={query} onChange={event => {setQuery(event.target.value);close();}} /></label>
      {tab === "real" ? <RealAssets view={view} onOpenAccounts={onOpenAccounts} query={query} addRequest={addRequest} inspect={inspect} selected={inspection?.key} /> : tab === "generated" ? <><LegacyCreativeArchive profileId={workspaceId} query={query}/><GeneratedContents key={workspaceId} query={query} inspect={inspect} selected={inspection?.key} /></> : <TrashAssets onCount={setTrashCount} query={query} />}</main>
      {tab !== "trash" && inspection && <LibraryInspector item={inspection} close={close} onSendToCanvas={onSendToCanvas} />}
    </div>
  </div>;
}
