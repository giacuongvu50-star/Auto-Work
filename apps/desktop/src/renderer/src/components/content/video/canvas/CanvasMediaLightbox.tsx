import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Maximize2,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import {
  getActiveNodeVersion,
  getNodeImageUrl,
  getNodeVideoUrl,
  type CanvasNodeRecord,
  type CanvasNodeVersion,
} from '@gravity/core';
import { fileUrl } from '@/lib/fileUrl';
import { canvasStore, useCanvasSelector } from './canvasStore';

function toPreviewSrc(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (/^(https?:|data:|blob:|file:)/i.test(pathOrUrl)) return pathOrUrl;
  return fileUrl(pathOrUrl);
}

interface DisplayVersion {
  id: string;
  label: string;
  url: string;
  previewSrc: string | null;
  tailPreviewSrc: string | null;
  isVideo: boolean;
  model?: string;
  prompt?: string;
  duration?: number;
  isRealVersion: boolean;
}

function PreviewVideo({ ver, compact }: { ver: DisplayVersion; compact: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p role="alert" className="p-4 text-sm">视频无法加载，请检查文件或使用系统播放器打开。</p>;
  return (
    <video
      aria-label={`视频预览 ${ver.label}`}
      src={toPreviewSrc(ver.url) ?? undefined}
      poster={ver.previewSrc ?? undefined}
      controls
      playsInline
      autoPlay={!compact}
      preload="metadata"
      className="h-full w-full object-contain"
      onError={() => setFailed(true)}
      onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
    />
  );
}

export function CanvasMediaLightbox() {
  const lightbox = useCanvasSelector((s) => s.lightbox);
  const nodes = useCanvasSelector((s) => s.nodes);

  const node = useMemo(
    () => (lightbox ? nodes.find((n) => n.id === lightbox.nodeId) ?? null : null),
    [lightbox, nodes]
  );

  const isVideoNode = Boolean(
    node && (node.type === 'VideoGenNode' || node.type === 'VideoCard' || node.type === 'FinalCutNode')
  );

  const versions: DisplayVersion[] = useMemo(() => {
    if (!node) return [];
    const list = (node.data?.versions ?? []) as CanvasNodeVersion[];
    if (list.length > 0) {
      return list.map((ver, idx) => ({
        id: ver.id,
        label: `V${idx + 1}`,
        url: ver.url,
        previewSrc: toPreviewSrc(isVideoNode ? ver.thumbnail_url || node.data?.snapshot?.thumbnail_url : ver.url),
        tailPreviewSrc: toPreviewSrc(ver.last_frame_url),
        isVideo: isVideoNode,
        model: ver.model || node.data?.snapshot?.model,
        prompt: ver.prompt || node.data?.params?.prompt,
        duration: ver.duration ?? node.data?.snapshot?.duration,
        isRealVersion: true,
      }));
    }
    const fallbackUrl = isVideoNode
      ? getNodeVideoUrl(node as unknown as CanvasNodeRecord)
      : getNodeImageUrl(node as unknown as CanvasNodeRecord);
    if (!fallbackUrl) return [];
    return [
      {
        id: 'snapshot',
        label: '当前',
        url: fallbackUrl,
        previewSrc: toPreviewSrc(
          isVideoNode
            ? node.data?.snapshot?.thumbnail_url || node.data?.snapshot?.first_frame_url
            : fallbackUrl
        ),
        tailPreviewSrc: toPreviewSrc(node.data?.snapshot?.last_frame_url),
        isVideo: isVideoNode,
        model: node.data?.snapshot?.model,
        prompt: node.data?.params?.prompt || node.data?.snapshot?.prompt,
        duration: node.data?.snapshot?.duration,
        isRealVersion: false,
      },
    ];
  }, [node, isVideoNode]);

  const activeVerId = useMemo(() => {
    if (!node) return null;
    const active = getActiveNodeVersion(node as unknown as CanvasNodeRecord);
    return active?.id ?? versions[versions.length - 1]?.id ?? null;
  }, [node, versions]);

  const [mode, setMode] = useState<'single' | 'compare'>('single');
  const [viewIndex, setViewIndex] = useState(0);
  const [leftIdx, setLeftIdx] = useState(0);
  const [rightIdx, setRightIdx] = useState(1);
  const [showTail, setShowTail] = useState(false);

  useEffect(() => {
    if (!lightbox || versions.length === 0) return;
    const activeIdx = Math.max(0, versions.findIndex((v) => v.id === activeVerId));
    setViewIndex(activeIdx);
    setShowTail(false);
    if (versions.length >= 2) {
      setMode(lightbox.compare ? 'compare' : 'single');
      setLeftIdx(Math.max(0, versions.length - 2));
      setRightIdx(versions.length - 1);
    } else {
      setMode('single');
    }
  }, [lightbox, activeVerId, versions.length]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        canvasStore.closeLightbox();
      } else if (e.key === 'ArrowLeft' && mode === 'single' && versions.length > 1) {
        setViewIndex((i) => (i - 1 + versions.length) % versions.length);
      } else if (e.key === 'ArrowRight' && mode === 'single' && versions.length > 1) {
        setViewIndex((i) => (i + 1) % versions.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox, mode, versions.length]);

  if (!lightbox || !node || versions.length === 0) return null;

  const current = versions[Math.min(viewIndex, versions.length - 1)] ?? versions[0];
  const leftVer = versions[Math.min(leftIdx, versions.length - 1)] ?? versions[0];
  const rightVer = versions[Math.min(rightIdx, versions.length - 1)] ?? versions[versions.length - 1];
  const title = node.data?.snapshot?.name || '画布素材预览';

  const applyActive = (ver: DisplayVersion) => {
    if (!ver.isRealVersion) return;
    canvasStore.setActiveNodeVersion(node.id, ver.id);
    canvasStore.showToast(`已将 ${ver.label} 设为生效版本`, 'success');
  };

  const renderStage = (ver: DisplayVersion, compact = false) => {
    const imgToDisplay = ver.isVideo && showTail && ver.tailPreviewSrc ? ver.tailPreviewSrc : ver.previewSrc;
    return (
      <div
        className={`relative flex w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/55 ${
          compact ? 'h-[52vh]' : 'h-[62vh]'
        }`}
      >
        {ver.isVideo && (compact || !showTail || !ver.tailPreviewSrc) ? (
          <PreviewVideo key={ver.url} ver={ver} compact={compact} />
        ) : imgToDisplay ? (
          <img
            src={imgToDisplay}
            alt={`${title} ${ver.label}`}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-xs text-white/60">
            <ImageIcon className="h-8 w-8 opacity-60" />
            <span>暂无缩略图预览</span>
          </div>
        )}

        {ver.isVideo && (
          <div className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2">
            <button
              type="button"
              onClick={() => void window.gravity.canvas.openMedia(ver.url)}
              className="flex items-center gap-1.5 rounded-full bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-lg hover:bg-rose-500"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              系统播放器播放{ver.duration ? `（${ver.duration}s）` : ''}
            </button>
            {ver.tailPreviewSrc && !compact && (
              <button
                type="button"
                onClick={() => setShowTail((v) => !v)}
                className="rounded-full border border-white/25 bg-black/70 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/85"
              >
                {showTail ? '返回视频' : '看自动尾帧'}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 预览灯箱`}
      className="fixed inset-0 z-[130] flex flex-col bg-slate-950/88 text-white backdrop-blur-md"
      onClick={() => canvasStore.closeLightbox()}
    >
      {/* Top Bar */}
      <header
        className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Maximize2 className="h-4 w-4 shrink-0 text-purple-300" />
          <span className="truncate text-sm font-semibold">{title}</span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">
            共 {versions.length} 个版本
          </span>
        </div>

        <div className="flex items-center gap-2">
          {versions.length >= 2 && (
            <div className="flex rounded-lg border border-white/15 bg-white/5 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('single')}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  mode === 'single' ? 'bg-white text-slate-900 font-semibold' : 'text-white/75 hover:text-white'
                }`}
              >
                {isVideoNode ? '视频预览' : '单图精看'}
              </button>
              <button
                type="button"
                onClick={() => setMode('compare')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors ${
                  mode === 'compare' ? 'bg-white text-slate-900 font-semibold' : 'text-white/75 hover:text-white'
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                A/B 抽卡对比
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              void window.gravity.canvas.exportFile(
                current.url,
                `${title}_${current.label}.${current.isVideo ? 'mp4' : 'png'}`
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs hover:bg-white/20"
          >
            <Download className="h-3.5 w-3.5" />
            另存
          </button>
          <button
            type="button"
            onClick={() => void window.gravity.canvas.openMedia(current.url)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs hover:bg-white/20"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            外部打开
          </button>
          <button
            type="button"
            onClick={() => canvasStore.closeLightbox()}
            aria-label="关闭大图预览"
            className="rounded-lg p-1.5 text-white/75 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div
        className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-4 overflow-y-auto px-6 py-4"
        onClick={(e) => e.stopPropagation()}
      >
        {mode === 'compare' && versions.length >= 2 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              { side: 'A', idx: leftIdx, setIdx: setLeftIdx, ver: leftVer },
              { side: 'B', idx: rightIdx, setIdx: setRightIdx, ver: rightVer },
            ].map(({ side, idx, setIdx, ver }) => {
              const isActive = ver.id === activeVerId;
              return (
                <div key={side} className="flex flex-col gap-2.5 rounded-2xl border border-white/12 bg-white/[0.04] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-bold">{side}</span>
                      <select
                        aria-label={`选择 ${side} 侧版本`}
                        value={idx}
                        onChange={(e) => setIdx(Number(e.target.value))}
                        className="rounded-lg border border-white/20 bg-slate-900 px-2 py-1 text-xs text-white"
                      >
                        {versions.map((v, vIdx) => (
                          <option key={v.id} value={vIdx}>
                            {v.label} {v.id === activeVerId ? '（当前生效）' : ''}
                          </option>
                        ))}
                      </select>
                      {ver.model && <span className="text-[11px] text-white/60">{ver.model}</span>}
                    </div>
                    {isActive ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        <Check className="h-3 w-3" />
                        当前生效
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => applyActive(ver)}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                      >
                        设为生效版本
                      </button>
                    )}
                  </div>
                  {renderStage(ver, true)}
                  {ver.prompt && (
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-white/70">{ver.prompt}</p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative">
              {renderStage(current)}
              {versions.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="上一版本"
                    onClick={() => setViewIndex((i) => (i - 1 + versions.length) % versions.length)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/85"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="下一版本"
                    onClick={() => setViewIndex((i) => (i + 1) % versions.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/85"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold">{current.label}</span>
                  {current.model && <span className="text-white/60">· {current.model}</span>}
                  {current.id === activeVerId && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      <Check className="h-2.5 w-2.5" />
                      当前生效
                    </span>
                  )}
                </div>
                {current.prompt && (
                  <p className="mt-1 line-clamp-2 text-[11px] text-white/70">{current.prompt}</p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {current.isRealVersion && current.id !== activeVerId && (
                  <button
                    type="button"
                    onClick={() => applyActive(current)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    设为生效版本
                  </button>
                )}
                {current.isRealVersion && versions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      canvasStore.deleteNodeVersion(node.id, current.id);
                      setViewIndex((i) => Math.max(0, i - 1));
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-400/35 bg-red-500/15 px-2.5 py-1.5 text-xs text-red-200 hover:bg-red-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除此版本
                  </button>
                )}
              </div>
            </div>

            {versions.length > 1 && (
              <div className="flex items-center justify-center gap-2 overflow-x-auto pb-1">
                {versions.map((ver, idx) => (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => setViewIndex(idx)}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs transition-colors ${
                      idx === viewIndex
                        ? 'border-purple-400 bg-purple-500/25 font-semibold text-white'
                        : 'border-white/15 bg-white/5 text-white/70 hover:text-white'
                    }`}
                  >
                    <span>{ver.label}</span>
                    {ver.id === activeVerId && <Check className="h-3 w-3 text-emerald-300" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
