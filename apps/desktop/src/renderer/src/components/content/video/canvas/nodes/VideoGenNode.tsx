import { useMemo, useState } from 'react';
import { Handle, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Camera,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Play,
  Upload,
} from 'lucide-react';
import {
  createNodeId,
  getActiveNodeVersion,
  PORT_COLORS,
  VIDEO_MODELS,
  resolveVideoModel,
  type CanvasNodeData,
} from '@gravity/core';
import {
  appendPromptClause,
  VIDEO_CAMERA_TEMPLATES,
  type CanvasPresetCategory,
} from '../canvasPresets';
import { canvasStore, useCanvasSelector } from '../canvasStore';
import {
  PresetPillBar,
  toPreviewSrc,
  useCanvasImageSources,
  useIsSingleSelected,
  useUpstream,
} from './nodeShared';

export function VideoGenNode({ id, data, selected }: NodeProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const edges = useCanvasSelector((s) => s.edges);
  const isSingleSelected = useIsSingleSelected(selected);
  const upstream = useUpstream(id);
  const imageSources = useCanvasImageSources(id);

  const [presetCat, setPresetCat] = useState<CanvasPresetCategory | null>(null);
  const [subTool, setSubTool] = useState<'first_frame' | 'last_frame' | 'camera' | null>(null);

  const cardData = (data ?? {}) as CanvasNodeData;
  const params = cardData.params ?? {};
  const task = cardData.task;
  const versions = cardData.versions ?? [];
  const activeVer = getActiveNodeVersion({
    id,
    type: 'VideoGenNode',
    position: { x: 0, y: 0 },
    data: cardData,
  });

  const isRunning = task?.status === 'running' || task?.status === 'queued';
  const isFailed = task?.status === 'failed';
  const videoPath = activeVer?.url || cardData.snapshot?.media_url || null;
  const posterSrc = toPreviewSrc(
    activeVer?.thumbnail_url || cardData.snapshot?.thumbnail_url || upstream.firstFrameUrl
  );

  const firstFrameSourceId = useMemo(
    () => edges.find((e) => e.target === id && e.targetHandle === 'first_frame')?.source ?? null,
    [edges, id]
  );
  const lastFrameSourceId = useMemo(
    () => edges.find((e) => e.target === id && e.targetHandle === 'last_frame')?.source ?? null,
    [edges, id]
  );

  const updateParam = (patch: Partial<NonNullable<CanvasNodeData['params']>>) => {
    canvasStore.updateNodeData(id, (prev) => ({
      ...prev,
      params: { ...prev.params, ...patch },
    }));
  };

  const handleRun = async () => {
    if (!canvasId || isRunning) return;
    await canvasStore.flushSave();
    void window.gravity.canvas.runNode(canvasId, id);
  };

  const handleUseLocalVideoFallback = async () => {
    if (!canvasId || !window.gravity?.canvas?.pickLocalMedia) return;
    try {
      const items = await window.gravity.canvas.pickLocalMedia(canvasId);
      const vid = items.find((item) => item.mediaKind === 'video');
      if (!vid) {
        if (items.length > 0) canvasStore.showToast('请选择视频文件（MP4/MOV/WebM）进行补位', 'info');
        return;
      }
      const verId = `ver_local_vid_${Date.now()}`;
      canvasStore.updateNodeData(id, (prev) => ({
        ...prev,
        active_version_id: verId,
        versions: [
          ...(prev.versions ?? []),
          {
            id: verId,
            url: vid.filePath,
            model: 'local-upload',
            prompt: prev.params?.prompt || '',
            aspect_ratio: prev.params?.aspect_ratio || '9:16',
            created_at: new Date().toISOString(),
          },
        ],
        snapshot: {
          ...prev.snapshot,
          name: prev.snapshot?.name || vid.name,
          media_url: vid.filePath,
        },
        task: { status: 'completed', progress: 100 },
      }));
      canvasStore.showToast(`已用本地视频「${vid.name}」补位当前镜头`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '本地视频补位失败', 'error');
    }
  };

  const handleUploadFrame = async () => {
    if (!canvasId || !window.gravity?.canvas?.pickLocalMedia) return;
    try {
      const items = await window.gravity.canvas.pickLocalMedia(canvasId);
      if (items.length === 0) return;
      const first = items[0];
      if (first.mediaKind === 'image') {
        const self = canvasStore.getState().nodes.find((n) => n.id === id);
        const frameNodeId = createNodeId('imagecard');
        canvasStore.addNode({
          id: frameNodeId,
          type: 'ImageCard',
          position: { x: (self?.position.x ?? 280) - 290, y: self?.position.y ?? 120 },
          data: {
            snapshot: {
              name: first.name,
              media_url: first.filePath,
              thumbnail_url: first.filePath,
            },
          },
        });
        canvasStore.onConnect({
          source: frameNodeId,
          target: id,
          sourceHandle: 'image',
          targetHandle: 'first_frame',
        });
        canvasStore.selectOnlyNode(id);
        canvasStore.showToast(`已导入「${first.name}」并接入首帧`, 'success');
      } else if (first.mediaKind === 'video') {
        canvasStore.updateNodeData(id, (prev) => ({
          ...prev,
          snapshot: {
            ...prev.snapshot,
            name: prev.snapshot?.name || first.name,
            media_url: first.filePath,
          },
        }));
        canvasStore.showToast(`已载入本地视频「${first.name}」`, 'success');
      }
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导入素材失败', 'error');
    }
  };

  const bindFrameEdge = (handle: 'first_frame' | 'last_frame', sourceId: string) => {
    const currentId = handle === 'first_frame' ? firstFrameSourceId : lastFrameSourceId;
    if (currentId === sourceId) {
      const toRemove = edges.filter((e) => e.target === id && e.targetHandle === handle);
      if (toRemove.length > 0) {
        canvasStore.onEdgesChange(toRemove.map((e) => ({ id: e.id, type: 'remove' as const })));
      }
    } else {
      canvasStore.onConnect({
        source: sourceId,
        target: id,
        sourceHandle: 'image',
        targetHandle: handle,
      });
    }
    setSubTool(null);
  };

  return (
    <div
      className={`gravity-canvas-card group relative w-[316px] rounded-2xl border transition-all ${
        selected
          ? 'is-node-selected border-rose-500 ring-2 ring-rose-500/25'
          : isFailed
            ? 'border-red-500/60'
            : 'hover:border-rose-500/50'
      } ${isRunning ? 'gravity-canvas-node-busy' : ''}`}
    >
      {/* 5 Explicit Left Target Handles */}
      {[
        { id: 'first_frame', top: '18%', label: '首帧', cls: `${PORT_COLORS.image.border} ${PORT_COLORS.image.bg}`, textCls: 'text-purple-600 dark:text-purple-300' },
        { id: 'last_frame', top: '34%', label: '尾帧', cls: `${PORT_COLORS.image.border} ${PORT_COLORS.image.bg}`, textCls: 'text-purple-600 dark:text-purple-300' },
        { id: 'ref_images', top: '50%', label: '参考图', cls: `${PORT_COLORS.image.border} ${PORT_COLORS.image.bg}`, textCls: 'text-purple-600 dark:text-purple-300' },
        { id: 'ref_audio', top: '66%', label: '音频', cls: `${PORT_COLORS.audio.border} ${PORT_COLORS.audio.bg}`, textCls: 'text-cyan-600 dark:text-cyan-300' },
        { id: 'prompt', top: '82%', label: '提示词', cls: `${PORT_COLORS.text.border} ${PORT_COLORS.text.bg}`, textCls: 'text-amber-600 dark:text-amber-300' },
      ].map((p) => (
        <div key={p.id}>
          <Handle
            id={p.id}
            type="target"
            position={Position.Left}
            style={{ top: p.top }}
            className={`!h-3 !w-3 !border-2 ${p.cls}`}
            title={`输入：${p.label}`}
          />
          <span
            style={{ top: p.top }}
            className={`gravity-canvas-port-badge gravity-port-hover-label pointer-events-none absolute -left-13 rounded-md px-1.5 py-0.5 text-[9px] font-medium ${p.textCls}`}
          >
            {p.label}
          </span>
        </div>
      ))}

      {/* Right Source Handles: Video + Tail Frame Continuity */}
      <Handle
        id="video"
        type="source"
        position={Position.Right}
        style={{ top: '42%' }}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.video.border} ${PORT_COLORS.video.bg}`}
        title="输出：视频片段（接入最终成片节点）"
      />
      <Handle
        id="last_frame"
        type="source"
        position={Position.Right}
        style={{ top: '68%' }}
        className="!h-3 !w-3 !border-2 !border-amber-200 !bg-amber-400"
        title="输出：自动抽尾帧（连入下一镜首帧实现连贯续接）"
      />
      <span
        style={{ top: '68%' }}
        className="gravity-canvas-port-badge gravity-port-hover-label pointer-events-none absolute -right-11 rounded-md px-1.5 py-0.5 text-[9px] font-medium text-amber-600 dark:text-amber-300"
      >
        尾帧
      </span>

      <div className="overflow-hidden rounded-2xl">
        <header className="flex h-8 items-center justify-between border-b border-[var(--gc-border)] bg-gradient-to-r from-rose-500/12 via-rose-500/[0.04] to-transparent px-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Film className="h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-300" />
            <span className="truncate text-[11px] font-semibold tracking-tight text-[var(--gc-text)]">
              {cardData.snapshot?.name || '生视频节点'}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[9.5px] tabular-nums">
            {(activeVer?.lipSyncAttempted || activeVer?.lipSync) && (
              <span className="whitespace-nowrap rounded-md bg-sky-500/15 px-1.5 py-0.5"
                title={activeVer.lipSync
                  ? '视频原声与配音时间差 ' + activeVer.lipSync.offsetMs + ' ms' +
                    (activeVer.lipSync.holdAt ? '，已定格多余尾音' : '')
                  : '无法可靠匹配音轨，已保留原画面，请检查口型'}>
                {activeVer.lipSync ? '对白已对齐' : '口型待核对'}
              </span>
            )}
            {upstream.firstFrameUrl && (
              <span className="rounded-md bg-purple-500/15 px-1.5 py-0.5 font-medium text-purple-700 dark:text-purple-200">首帧</span>
            )}
            {upstream.lastFrameUrl && (
              <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-200">尾帧</span>
            )}
            {videoPath && (
              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                {cardData.snapshot?.duration ?? params.duration_seconds ?? 5}s
              </span>
            )}
          </div>
        </header>

        <div className="space-y-1.5 p-2">
          <div className="relative h-56 w-full overflow-hidden rounded-xl bg-[var(--gc-media-bg)] ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.08]">
            {posterSrc ? (
              <>
                <img src={posterSrc} alt="视频封面" className="h-full w-full object-cover" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-black/45 via-black/10 to-transparent" />
                <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums text-white/95 backdrop-blur-sm">
                  {params.aspect_ratio || '9:16'}
                </span>
                <button
                  type="button"
                  onClick={() => canvasStore.openLightbox(id, false)}
                  className="nodrag absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-black/80 group-hover:opacity-100"
                  title="大图预览 / 首尾帧与抽卡对比"
                  aria-label="放大视频预览"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center text-[11px] text-[var(--gc-muted)]">
                <Film className="h-6 w-6 text-rose-500/50" />
                <div className="text-[10px]">点击选中展开底部悬浮创作栏</div>
                <div className="nodrag flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleUploadFrame()}
                    className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-[10px] font-medium text-[var(--gc-text)] hover:border-rose-500"
                  >
                    <Upload className="h-3 w-3" />
                    导入首帧
                  </button>
                  <button
                    type="button"
                    onClick={() => canvasStore.selectOnlyNode(id)}
                    className="flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 text-[10px] font-medium text-rose-600"
                  >
                    <Film className="h-3 w-3" />
                    AI 生视频
                  </button>
                </div>
              </div>
            )}

            {videoPath && !isRunning && (
              <button
                type="button"
                onClick={() => canvasStore.openLightbox(id, false)}
                className="nodrag absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-rose-600/95 text-white shadow-xl transition-transform hover:scale-110"
                title="在画布中播放" aria-label="预览视频"
              >
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              </button>
            )}

            {isRunning && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--gc-overlay-bg)] px-3 text-center backdrop-blur-[2px]">
                <Loader2 className="h-5 w-5 animate-spin text-rose-500" />
                <span className="text-[11px] font-medium text-[var(--gc-text)]">{task?.label || '视频生成中…'}</span>
              </div>
            )}

            {isFailed && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-red-950/88 px-3.5 text-center text-white backdrop-blur-[2px]">
                <AlertCircle className="h-5 w-5 shrink-0 text-red-300" />
                <span className="line-clamp-4 text-[10.5px] leading-relaxed text-white/95">
                  {task?.error || '视频生成失败'}
                </span>
                <div className="nodrag mt-0.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleRun()}
                    className="rounded-lg bg-white/18 px-2.5 py-1 text-[10px] font-medium text-white transition-colors hover:bg-white/28"
                  >
                    重试生成
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseLocalVideoFallback()}
                    className="flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-900 transition-colors hover:bg-white/90"
                  >
                    <Upload className="h-3 w-3" />
                    本地视频补位
                  </button>
                </div>
              </div>
            )}
          </div>

          {versions.length > 1 && (
            <div className="nodrag flex items-center gap-1 overflow-x-auto">
              {versions.map((ver, idx) => (
                <button
                  key={ver.id}
                  type="button"
                  onClick={() => canvasStore.setActiveNodeVersion(id, ver.id)}
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                    ver.id === activeVer?.id
                      ? 'border-rose-500 bg-rose-500/15 text-rose-600'
                      : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-muted)] hover:text-[var(--gc-text)]'
                  }`}
                >
                  V{idx + 1}
                </button>
              ))}
              <button
                type="button"
                onClick={() => canvasStore.openLightbox(id, true)}
                className="ml-auto rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-200"
              >
                A/B 对比
              </button>
            </div>
          )}

          {!isSingleSelected && (params.prompt || '').trim() && (
            <p className="line-clamp-2 px-0.5 text-[11px] leading-relaxed text-[var(--gc-text-secondary)]">
              {params.prompt}
            </p>
          )}
        </div>
      </div>

      {/* LibTV Floating Bottom Video Composer */}
      <NodeToolbar
        isVisible={isSingleSelected}
        position={Position.Bottom}
        offset={12}
        className="z-50"
      >
        <div
          aria-label="生视频悬浮创作栏"
          className="gravity-libtv-composer gravity-canvas-panel nodrag nopan nowheel w-[464px] space-y-2 rounded-2xl p-2.5"
        >
          <PresetPillBar
            categories={['style', 'rhythm', 'effect']}
            activeCat={presetCat}
            onToggle={(cat) => {
              setSubTool(null);
              setPresetCat((prev) => (prev === cat ? null : cat));
            }}
            onPickPreset={(clause, title) => {
              updateParam({ prompt: appendPromptClause(params.prompt, clause) });
              setPresetCat(null);
              canvasStore.showToast(`已叠加预设「${title}」`, 'info');
            }}
          />

          <div className="relative space-y-2 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] p-2.5">
            {(subTool === 'first_frame' || subTool === 'last_frame') && (
              <div className="gravity-libtv-subpopover is-floating gravity-canvas-panel rounded-2xl p-2.5">
                <div className="mb-1.5 text-[11px] font-semibold text-[var(--gc-text)]">
                  选择画布图片绑定为{subTool === 'first_frame' ? '首帧' : '尾帧'}
                </div>
                {imageSources.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-[var(--gc-muted)]">
                    画布暂无可用图片，可先生成分镜图或点击「+ 上传」
                  </div>
                ) : (
                  <div className="grid max-h-44 grid-cols-3 gap-1.5 overflow-y-auto">
                    {imageSources.map(({ node, imgUrl }) => {
                      const active =
                        (subTool === 'first_frame' ? firstFrameSourceId : lastFrameSourceId) === node.id;
                      const src = toPreviewSrc(imgUrl);
                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => bindFrameEdge(subTool, node.id)}
                          className={`overflow-hidden rounded-lg border text-left transition-all ${
                            active
                              ? 'border-rose-500 ring-1 ring-rose-500'
                              : 'border-[var(--gc-border)] hover:border-rose-500/50'
                          }`}
                        >
                          <div className="h-14 w-full bg-[var(--gc-media-bg)]">
                            {src && <img src={src} alt="" className="h-full w-full object-cover" />}
                          </div>
                          <div className="truncate px-1.5 py-1 text-[10px] text-[var(--gc-text)]">
                            {active ? '✓ ' : ''}
                            {node.data?.snapshot?.name || '图片'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {subTool === 'camera' && (
              <div className="gravity-libtv-subpopover is-floating gravity-canvas-panel rounded-2xl p-2.5">
                <div className="mb-1.5 text-[11px] font-semibold text-[var(--gc-text)]">常用电影运镜模板</div>
                <div className="space-y-1">
                  {VIDEO_CAMERA_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => {
                        updateParam({ prompt: appendPromptClause(params.prompt, tpl.text) });
                        setSubTool(null);
                      }}
                      className="w-full rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-2 text-left transition-colors hover:border-rose-500"
                    >
                      <div className="text-[11px] font-medium text-[var(--gc-text)]">{tpl.label}</div>
                      <div className="mt-0.5 line-clamp-1 text-[10px] text-[var(--gc-muted)]">{tpl.text}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleUploadFrame()}
                className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-rose-500"
              >
                <Upload className="h-3 w-3" />
                + 上传
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetCat(null);
                  setSubTool((prev) => (prev === 'first_frame' ? null : 'first_frame'));
                }}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  subTool === 'first_frame' || Boolean(firstFrameSourceId)
                    ? 'border-purple-500 bg-purple-500/15 text-purple-600'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)] hover:border-rose-500'
                }`}
              >
                <ImageIcon className="h-3 w-3" />
                {firstFrameSourceId ? '已绑首帧' : '首帧'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetCat(null);
                  setSubTool((prev) => (prev === 'last_frame' ? null : 'last_frame'));
                }}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  subTool === 'last_frame' || Boolean(lastFrameSourceId)
                    ? 'border-amber-500 bg-amber-500/15 text-amber-600'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)] hover:border-rose-500'
                }`}
              >
                <ImageIcon className="h-3 w-3" />
                {lastFrameSourceId ? '已绑尾帧' : '尾帧'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetCat(null);
                  setSubTool((prev) => (prev === 'camera' ? null : 'camera'));
                }}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  subTool === 'camera'
                    ? 'border-rose-500 bg-rose-500/15 text-rose-600'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)] hover:border-rose-500'
                }`}
              >
                <Camera className="h-3 w-3" />
                运镜模板
              </button>
            </div>

            <textarea
              value={params.prompt ?? ''}
              onChange={(e) => updateParam({ prompt: e.target.value })}
              rows={3}
              placeholder="输入运镜轨迹、人物动作、情绪节奏与物理动态描述…"
              className="gravity-canvas-field w-full resize-none p-2 text-xs leading-relaxed"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <select
                  aria-label="视频模型"
                  value={resolveVideoModel(params.model)}
                  onChange={(e) => updateParam({ model: e.target.value })}
                  className="gravity-canvas-field min-w-0 flex-1 px-2 py-1 text-[11px]"
                >
                  {VIDEO_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="视频时长"
                  value={params.duration_seconds ?? 6}
                  onChange={(e) => updateParam({ duration_seconds: Number(e.target.value) })}
                  className="gravity-canvas-field w-[62px] px-2 py-1 text-[11px]"
                >
                  {[4, 5, 6, 8, 10].map((d) => (
                    <option key={d} value={d}>
                      {d}s
                    </option>
                  ))}
                </select>
                <select
                  aria-label="视频画幅"
                  value={params.aspect_ratio || '9:16'}
                  onChange={(e) => updateParam({ aspect_ratio: e.target.value })}
                  className="gravity-canvas-field w-[80px] px-2 py-1 text-[11px]"
                >
                  {['9:16', '16:9'].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void handleRun()}
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-rose-500 disabled:opacity-45"
              >
                {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Film className="h-3.5 w-3.5" />}
                {versions.length > 0 ? `再抽一条 (V${versions.length + 1})` : '生成视频'}
              </button>
            </div>
          </div>
        </div>
      </NodeToolbar>
    </div>
  );
}

