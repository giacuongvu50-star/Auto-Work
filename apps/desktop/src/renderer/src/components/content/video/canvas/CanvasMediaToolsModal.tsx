import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Crop,
  Film,
  Loader2,
  Scissors,
  Sparkles,
  Type,
  Volume2,
  X,
} from 'lucide-react';
import {
  createNodeId,
  getNodeImageUrl,
  getNodeVideoUrl,
  type CanvasNodeRecord,
} from '@gravity/core';
import { fileUrl } from '@/lib/fileUrl';
import {
  canvasStore,
  useCanvasSelector,
  type CanvasMediaToolTab,
  type FlowCanvasNode,
} from './canvasStore';

type TitleTheme = 'obsidian' | 'sunrise' | 'editorial' | 'emerald';
type CropRatio = '9:16' | '3:4' | '16:9' | '1:1' | '4:3';

const TITLE_THEME_OPTIONS: Array<{
  id: TitleTheme;
  label: string;
  previewBg: string;
  textCls: string;
  subCls: string;
}> = [
  {
    id: 'obsidian',
    label: '暗夜电影',
    previewBg: 'linear-gradient(135deg, #0d0f1a 0%, #1e1b4b 100%)',
    textCls: 'text-white',
    subCls: 'text-slate-300',
  },
  {
    id: 'sunrise',
    label: '暖金日出',
    previewBg: 'linear-gradient(135deg, #1f1210 0%, #7c2d12 100%)',
    textCls: 'text-amber-50',
    subCls: 'text-amber-200',
  },
  {
    id: 'editorial',
    label: '杂志留白',
    previewBg: 'linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%)',
    textCls: 'text-slate-900',
    subCls: 'text-slate-600',
  },
  {
    id: 'emerald',
    label: '极光翡翠',
    previewBg: 'linear-gradient(135deg, #041b15 0%, #065f46 100%)',
    textCls: 'text-emerald-50',
    subCls: 'text-emerald-200',
  },
];

const CROP_OPTIONS: Array<{ value: CropRatio; label: string; desc: string }> = [
  { value: '9:16', label: '9:16 竖屏', desc: '抖音 / 小红书 / 视频号（720×1280）' },
  { value: '3:4', label: '3:4 图文', desc: '小红书 / 抖音图文竖卡（960×1280）' },
  { value: '16:9', label: '16:9 横屏', desc: 'B站 / 官网 / 宽屏演示（1280×720）' },
  { value: '1:1', label: '1:1 方形', desc: '图文封面 / 信息流方图（1080×1080）' },
  { value: '4:3', label: '4:3 经典', desc: '复古叙事 / 教程演示（1280×960）' },
];

export function CanvasMediaToolsModal({
  onFocusNode,
}: {
  onFocusNode?: (nodeId: string) => void;
}) {
  const modal = useCanvasSelector((s) => s.mediaToolModal);
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const nodes = useCanvasSelector((s) => s.nodes);

  const videoNodes = useMemo(
    () =>
      nodes
        .map((n) => {
          const rec = n as unknown as CanvasNodeRecord;
          const videoUrl = getNodeVideoUrl(rec);
          if (!videoUrl) return null;
          return {
            node: n,
            name: n.data?.snapshot?.name || '视频片段',
            videoUrl,
            posterUrl: getNodeImageUrl(rec),
            duration: typeof n.data?.snapshot?.duration === 'number' ? n.data.snapshot.duration : 5,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    [nodes]
  );

  const [tab, setTab] = useState<CanvasMediaToolTab>('title-card');
  const [selectedVideoNodeId, setSelectedVideoNodeId] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Title card state
  const [titleText, setTitleText] = useState('3 个技巧让效率翻倍');
  const [subtitleText, setSubtitleText] = useState('Gravity 节点工作流实战拆解');
  const [badgeText, setBadgeText] = useState('CHAPTER 01');
  const [titleTheme, setTitleTheme] = useState<TitleTheme>('obsidian');
  const [titleRatio, setTitleRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [titleDuration, setTitleDuration] = useState<number>(3);

  // Trim state
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);
  const [clipDuration, setClipDuration] = useState(5);
  const [filmstrip, setFilmstrip] = useState<Array<{ time: number; path: string }>>([]);

  // Crop state
  const [cropRatio, setCropRatio] = useState<CropRatio>('9:16');

  useEffect(() => {
    if (!modal) return;
    setTab(modal.tab);
    const defaultId =
      (modal.sourceNodeId && videoNodes.some((v) => v.node.id === modal.sourceNodeId)
        ? modal.sourceNodeId
        : videoNodes[0]?.node.id) ?? '';
    setSelectedVideoNodeId(defaultId);
  }, [modal, videoNodes]);

  const activeVideo = useMemo(
    () => videoNodes.find((v) => v.node.id === selectedVideoNodeId) ?? videoNodes[0] ?? null,
    [videoNodes, selectedVideoNodeId]
  );

  useEffect(() => {
    if (!modal || tab !== 'trim' || !activeVideo || !canvasId) return;
    const dur = Math.max(0.5, activeVideo.duration || 5);
    setClipDuration(dur);
    setTrimStart(0);
    setTrimEnd(dur);
    setFilmstrip([]);

    if (!window.gravity?.canvas?.clipFilmstrip) return;
    let cancelled = false;
    window.gravity.canvas
      .clipFilmstrip(canvasId, activeVideo.videoUrl, 5)
      .then((res) => {
        if (cancelled) return;
        setFilmstrip(res.frames ?? []);
        if (res.duration > 0) {
          const rounded = Math.round(res.duration * 10) / 10;
          setClipDuration(rounded);
          setTrimEnd(rounded);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [modal, tab, activeVideo, canvasId]);

  if (!modal) return null;

  const placementNear = (srcNode?: FlowCanvasNode | null): { x: number; y: number } => {
    if (srcNode) {
      return { x: Math.round(srcNode.position.x + 360), y: Math.round(srcNode.position.y) };
    }
    const all = canvasStore.getState().nodes;
    if (all.length === 0) return { x: 140, y: 120 };
    const maxX = Math.max(...all.map((n) => n.position.x));
    const minY = Math.min(...all.map((n) => n.position.y));
    return { x: Math.round(maxX + 340), y: Math.round(minY) };
  };

  const handleCreateTitleCard = async () => {
    if (!canvasId || !titleText.trim() || busy) return;
    setBusy(true);
    try {
      const res = await window.gravity.canvas.createTitleCard(canvasId, {
        title: titleText.trim(),
        subtitle: subtitleText.trim() || undefined,
        badge: badgeText.trim() || undefined,
        theme: titleTheme,
        aspectRatio: titleRatio,
        durationSeconds: titleDuration,
      });
      const nodeId = createNodeId('titlecard');
      canvasStore.addNode({
        id: nodeId,
        type: 'VideoCard',
        position: placementNear(null),
        data: {
          ref_type: 'asset',
          ref_id: res.assetId ?? null,
          snapshot: {
            name: `标题卡 · ${titleText.trim().slice(0, 18)}`,
            media_url: res.filePath,
            thumbnail_url: res.posterPath,
            duration: res.durationSeconds,
            aspect_ratio: res.aspectRatio,
          },
        },
      });
      canvasStore.selectOnlyNode(nodeId);
      onFocusNode?.(nodeId);
      canvasStore.showToast(`已离线渲染标题卡并加入画布（${res.durationSeconds}s）`, 'success');
      canvasStore.closeMediaTool();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '渲染标题卡失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTrimVideo = async () => {
    if (!canvasId || !activeVideo || busy) return;
    setBusy(true);
    try {
      const res = await window.gravity.canvas.trimVideo(canvasId, {
        videoPath: activeVideo.videoUrl,
        startSeconds: trimStart,
        endSeconds: trimEnd,
        title: `${activeVideo.name} · 裁剪`,
      });
      const nodeId = createNodeId('videocard');
      canvasStore.addNode({
        id: nodeId,
        type: 'VideoCard',
        position: placementNear(activeVideo.node),
        data: {
          ref_type: 'asset',
          ref_id: res.assetId ?? null,
          snapshot: {
            name: `${activeVideo.name} · 裁剪`,
            media_url: res.filePath,
            thumbnail_url: res.posterPath,
            duration: res.durationSeconds,
          },
        },
      });
      canvasStore.selectOnlyNode(nodeId);
      onFocusNode?.(nodeId);
      canvasStore.showToast(`已完成单镜精准裁剪（${res.durationSeconds}s）`, 'success');
      canvasStore.closeMediaTool();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '单镜裁剪失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCropVideo = async () => {
    if (!canvasId || !activeVideo || busy) return;
    setBusy(true);
    try {
      const res = await window.gravity.canvas.cropVideo(canvasId, {
        videoPath: activeVideo.videoUrl,
        aspectRatio: cropRatio,
        title: `${activeVideo.name} · ${cropRatio}`,
      });
      const nodeId = createNodeId('videocard');
      canvasStore.addNode({
        id: nodeId,
        type: 'VideoCard',
        position: placementNear(activeVideo.node),
        data: {
          ref_type: 'asset',
          ref_id: res.assetId ?? null,
          snapshot: {
            name: `${activeVideo.name} · ${cropRatio}`,
            media_url: res.filePath,
            thumbnail_url: res.posterPath,
            duration: res.durationSeconds,
            aspect_ratio: cropRatio,
          },
        },
      });
      canvasStore.selectOnlyNode(nodeId);
      onFocusNode?.(nodeId);
      canvasStore.showToast(`已裁切为 ${cropRatio} 并加入画布`, 'success');
      canvasStore.closeMediaTool();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '画幅裁切失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExtractAudio = async () => {
    if (!canvasId || !activeVideo || busy) return;
    setBusy(true);
    try {
      const res = await window.gravity.canvas.extractAudio(canvasId, {
        videoPath: activeVideo.videoUrl,
      });
      const nodeId = createNodeId('audiocard');
      canvasStore.addNode({
        id: nodeId,
        type: 'AudioCard',
        position: placementNear(activeVideo.node),
        data: {
          text: '',
          snapshot: {
            name: `${activeVideo.name} · 提取音轨`,
            media_url: res.filePath,
            duration: res.durationSeconds,
          },
        },
      });
      canvasStore.selectOnlyNode(nodeId);
      onFocusNode?.(nodeId);
      canvasStore.showToast(`已提取独立 MP3 音轨（${res.durationSeconds}s）`, 'success');
      canvasStore.closeMediaTool();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '提取音轨失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const currentTheme = TITLE_THEME_OPTIONS.find((t) => t.id === titleTheme) ?? TITLE_THEME_OPTIONS[0];

  return createPortal(
    <div
      className="fixed inset-0 z-[125] flex items-center justify-center bg-[var(--gc-backdrop)] p-5 backdrop-blur-sm"
      onClick={() => canvasStore.closeMediaTool()}
    >
      <div
        role="dialog"
        aria-label="本地 FFmpeg 专业工具箱"
        className="gravity-canvas-panel flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-[var(--gc-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold text-[var(--gc-text)]">本地 FFmpeg 专业工具箱</h3>
            <span className="rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-foreground)]">
              零云端费用 · 本地离线
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭工具箱"
            onClick={() => canvasStore.closeMediaTool()}
            className="rounded-lg p-1.5 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* 4-Tool Tab Bar */}
        <div className="grid shrink-0 grid-cols-4 gap-1.5 border-b border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-5 py-2.5">
          {(
            [
              { id: 'title-card', label: '片头标题卡', icon: Type },
              { id: 'trim', label: '单镜裁剪', icon: Scissors },
              { id: 'crop', label: '画幅裁切', icon: Crop },
              { id: 'extract-audio', label: '提取音轨', icon: Volume2 },
            ] as Array<{ id: CanvasMediaToolTab; label: string; icon: typeof Type }>
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm'
                    : 'bg-[var(--gc-card-bg)] text-[var(--gc-text-secondary)] hover:text-[var(--gc-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Tool Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'title-card' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Live Visual Preview */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--gc-border)] bg-[var(--gc-media-bg)] p-4">
                <div
                  className={`flex flex-col items-center justify-center rounded-xl p-5 text-center shadow-lg transition-all ${
                    titleRatio === '9:16'
                      ? 'aspect-[9/16] w-40'
                      : titleRatio === '1:1'
                        ? 'aspect-square w-48'
                        : 'aspect-video w-full'
                  }`}
                  style={{ background: currentTheme.previewBg }}
                >
                  {badgeText.trim() && (
                    <span className="mb-2 rounded-full bg-white/15 px-2.5 py-0.5 text-[9px] font-semibold tracking-wider text-white">
                      {badgeText.trim()}
                    </span>
                  )}
                  <div className={`text-sm font-bold leading-snug ${currentTheme.textCls}`}>
                    {titleText.trim() || '请输入主标题'}
                  </div>
                  <div className="my-2 h-0.5 w-8 rounded-full bg-purple-400/80" />
                  {subtitleText.trim() && (
                    <div className={`text-[10px] leading-relaxed ${currentTheme.subCls}`}>
                      {subtitleText.trim()}
                    </div>
                  )}
                </div>
                <span className="mt-2.5 text-[10px] text-[var(--gc-muted)]">
                  自动附带淡入淡出与标准音轨，可直接接进成片剪辑
                </span>
              </div>

              {/* Config Form */}
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                    主标题（支持换行）
                  </label>
                  <textarea
                    value={titleText}
                    onChange={(e) => setTitleText(e.target.value)}
                    rows={2}
                    placeholder="例如：3 个技巧让效率翻倍"
                    className="gravity-canvas-field w-full resize-none p-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                    副标题（可选）
                  </label>
                  <input
                    value={subtitleText}
                    onChange={(e) => setSubtitleText(e.target.value)}
                    placeholder="补充说明或账号主张…"
                    className="gravity-canvas-field w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                    顶部角标（可选）
                  </label>
                  <input
                    value={badgeText}
                    onChange={(e) => setBadgeText(e.target.value)}
                    placeholder="CHAPTER 01 / 干货拆解"
                    className="gravity-canvas-field w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                    视觉主题
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {TITLE_THEME_OPTIONS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTitleTheme(t.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                          titleTheme === t.id
                            ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                            : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                      画幅
                    </label>
                    <select
                      aria-label="标题卡画幅"
                      value={titleRatio}
                      onChange={(e) => setTitleRatio(e.target.value as '9:16' | '16:9' | '1:1')}
                      className="gravity-canvas-field w-full px-2 py-1.5 text-xs"
                    >
                      <option value="9:16">9:16 竖屏</option>
                      <option value="16:9">16:9 横屏</option>
                      <option value="1:1">1:1 方形</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                      时长
                    </label>
                    <select
                      aria-label="标题卡时长"
                      value={titleDuration}
                      onChange={(e) => setTitleDuration(Number(e.target.value))}
                      className="gravity-canvas-field w-full px-2 py-1.5 text-xs"
                    >
                      {[2, 3, 4, 5].map((d) => (
                        <option key={d} value={d}>
                          {d} 秒
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || !titleText.trim()}
                  onClick={() => void handleCreateTitleCard()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] py-2 text-xs font-medium text-[var(--primary-foreground)] shadow-sm hover:opacity-90 disabled:opacity-45"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {busy ? '本地渲染 MP4 中…' : '生成标题卡并加入画布'}
                </button>
              </div>
            </div>
          ) : videoNodes.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-center text-xs text-[var(--gc-muted)]">
              <Film className="h-8 w-8 opacity-45" />
              <div>当前画布暂无已就绪的视频节点</div>
              <div className="text-[11px]">请先导入本地视频、生成镜头或先用「片头标题卡」创建一个视频卡</div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Source Video Picker */}
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
                  选择画布视频节点
                </label>
                <select
                  aria-label="选择目标视频节点"
                  value={activeVideo?.node.id ?? ''}
                  onChange={(e) => setSelectedVideoNodeId(e.target.value)}
                  className="gravity-canvas-field w-full px-3 py-2 text-xs"
                >
                  {videoNodes.map((v) => (
                    <option key={v.node.id} value={v.node.id}>
                      {v.name}（约 {v.duration}s）
                    </option>
                  ))}
                </select>
              </div>

              {tab === 'trim' && (
                <div className="space-y-3.5">
                  {filmstrip.length > 0 && (
                    <div className="grid grid-cols-5 gap-1.5">
                      {filmstrip.map((fr, idx) => {
                        const outside = fr.time < trimStart || fr.time > trimEnd;
                        return (
                          <div
                            key={idx}
                            className={`relative overflow-hidden rounded-lg border ${
                              outside ? 'border-[var(--gc-border)] opacity-35' : 'border-[var(--primary)]'
                            }`}
                          >
                            <img src={fileUrl(fr.path)} alt="" className="h-16 w-full object-cover" />
                            <span className="absolute bottom-0.5 right-1 rounded bg-black/65 px-1 text-[9px] text-white">
                              {fr.time.toFixed(1)}s
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3 text-xs">
                      <div className="mb-1.5 flex items-center justify-between text-[var(--gc-text-secondary)]">
                        <span>入点（开始）</span>
                        <span className="font-semibold text-[var(--gc-text)]">{trimStart.toFixed(1)}s</span>
                      </div>
                      <input
                        aria-label="裁剪入点"
                        type="range"
                        min={0}
                        max={Math.max(0, Number((trimEnd - 0.3).toFixed(1)))}
                        step={0.1}
                        value={trimStart}
                        onChange={(e) => setTrimStart(Number(e.target.value))}
                        className="w-full accent-[var(--primary)]"
                      />
                    </div>
                    <div className="rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3 text-xs">
                      <div className="mb-1.5 flex items-center justify-between text-[var(--gc-text-secondary)]">
                        <span>出点（结束）</span>
                        <span className="font-semibold text-[var(--gc-text)]">{trimEnd.toFixed(1)}s</span>
                      </div>
                      <input
                        aria-label="裁剪出点"
                        type="range"
                        min={Math.min(clipDuration, Number((trimStart + 0.3).toFixed(1)))}
                        max={clipDuration}
                        step={0.1}
                        value={trimEnd}
                        onChange={(e) => setTrimEnd(Number(e.target.value))}
                        className="w-full accent-[var(--primary)]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-[var(--gc-card-soft)] px-3 py-2 text-xs text-[var(--gc-text-secondary)]">
                    <span>裁剪后有效时长：约 {Math.max(0.3, trimEnd - trimStart).toFixed(1)}s</span>
                    <span>保留原节点，产物作为新视频卡加入画布</span>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTrimVideo()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] py-2 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-45"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
                    {busy ? '本地 FFmpeg 裁剪中…' : '执行单镜裁剪并加入画布'}
                  </button>
                </div>
              )}

              {tab === 'crop' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-2">
                    {CROP_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setCropRatio(opt.value)}
                        className={`rounded-xl border p-3 text-left transition-colors ${
                          cropRatio === opt.value
                            ? 'border-[var(--primary)] bg-[var(--primary-soft)]'
                            : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] hover:border-[var(--primary)]/50'
                        }`}
                      >
                        <div className="text-xs font-semibold text-[var(--gc-text)]">{opt.label}</div>
                        <div className="mt-0.5 text-[10px] text-[var(--gc-muted)]">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCropVideo()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] py-2 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-45"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crop className="h-3.5 w-3.5" />}
                    {busy ? '本地 FFmpeg 居中裁切中…' : `裁切为 ${cropRatio} 并加入画布`}
                  </button>
                </div>
              )}

              {tab === 'extract-audio' && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3.5 text-xs leading-relaxed text-[var(--gc-text-secondary)]">
                    将从「<span className="font-semibold text-[var(--gc-text)]">{activeVideo?.name}</span>」离线提取
                    192kbps 高质量 MP3 音轨，并自动生成新的「配音 / 音频卡」节点，可直接连入最终成片节点作为音轨或 BGM。
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleExtractAudio()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-cyan-600 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-45"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
                    {busy ? '正在提取 MP3 音轨…' : '提取独立音轨并加入画布'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
