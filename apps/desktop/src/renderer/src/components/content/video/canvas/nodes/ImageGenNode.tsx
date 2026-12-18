import { useMemo, useState } from 'react';
import { Handle, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Grid2x2,
  Image as ImageIcon,
  Link2,
  Loader2,
  Maximize2,
  ShieldCheck,
  Sparkles,
  Type,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  createNodeId,
  getActiveNodeVersion,
  IMAGE_MODELS,
  PORT_COLORS,
  type CanvasNodeData,
} from '@gravity/core';
import {
  appendPromptClause,
  IMAGE_PROMPT_STARTERS,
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

export function ImageGenNode({ id, data, selected }: NodeProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const edges = useCanvasSelector((s) => s.edges);
  const isSingleSelected = useIsSingleSelected(selected);
  const upstream = useUpstream(id);
  const imageSources = useCanvasImageSources(id);

  const [presetCat, setPresetCat] = useState<CanvasPresetCategory | null>(null);
  const [subTool, setSubTool] = useState<'refs' | 'starters' | null>(null);

  const cardData = (data ?? {}) as CanvasNodeData;
  const params = cardData.params ?? {};
  const task = cardData.task;
  const versions = cardData.versions ?? [];
  const activeVer = getActiveNodeVersion({
    id,
    type: 'ImageGenNode',
    position: { x: 0, y: 0 },
    data: cardData,
  });

  const isRunning = task?.status === 'running' || task?.status === 'queued';
  const isFailed = task?.status === 'failed';
  const imgSrc = toPreviewSrc(activeVer?.url || cardData.snapshot?.media_url);
  const checks = activeVer?.checks;

  const connectedRefIds = useMemo(
    () =>
      new Set(
        edges
          .filter((e) => e.target === id && (e.targetHandle === 'ref_images' || !e.targetHandle))
          .map((e) => e.source)
      ),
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

  const handleUseLocalFallback = async () => {
    if (!canvasId || !window.gravity?.canvas?.pickLocalMedia) return;
    try {
      const items = await window.gravity.canvas.pickLocalMedia(canvasId);
      const image = items.find((item) => item.mediaKind === 'image');
      if (!image) {
        if (items.length > 0) canvasStore.showToast('请选择图片文件（PNG/JPG/WebP）进行补位', 'info');
        return;
      }
      const verId = `ver_local_${Date.now()}`;
      canvasStore.updateNodeData(id, (prev) => ({
        ...prev,
        active_version_id: verId,
        versions: [
          ...(prev.versions ?? []),
          {
            id: verId,
            url: image.filePath,
            thumbnail_url: image.filePath,
            model: 'local-upload',
            prompt: prev.params?.prompt || '',
            aspect_ratio: prev.params?.aspect_ratio || '3:4',
            created_at: new Date().toISOString(),
          },
        ],
        snapshot: {
          ...prev.snapshot,
          media_url: image.filePath,
          thumbnail_url: image.filePath,
        },
        task: { status: 'completed', progress: 100 },
      }));
      canvasStore.showToast(`已用本地图「${image.name}」补位当前节点`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '本地图补位失败', 'error');
    }
  };

  const handleUploadReference = async () => {
    if (!canvasId || !window.gravity?.canvas?.pickLocalMedia) return;
    try {
      const items = await window.gravity.canvas.pickLocalMedia(canvasId);
      const images = items.filter((item) => item.mediaKind === 'image');
      if (images.length === 0) {
        if (items.length > 0) canvasStore.showToast('请选择图片文件作为参考图', 'info');
        return;
      }
      const self = canvasStore.getState().nodes.find((n) => n.id === id);
      const baseX = (self?.position.x ?? 260) - 290;
      const baseY = self?.position.y ?? 120;
      for (let i = 0; i < images.length; i += 1) {
        const item = images[i];
        const refId = createNodeId('imagecard');
        canvasStore.addNode({
          id: refId,
          type: 'ImageCard',
          position: { x: baseX, y: baseY + i * 210 },
          data: {
            snapshot: {
              name: item.name,
              media_url: item.filePath,
              thumbnail_url: item.filePath,
            },
          },
        });
        canvasStore.onConnect({
          source: refId,
          target: id,
          sourceHandle: 'image',
          targetHandle: 'ref_images',
        });
      }
      canvasStore.selectOnlyNode(id);
      canvasStore.showToast(`已导入并接入 ${images.length} 张参考图`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导入参考图失败', 'error');
    }
  };

  const toggleCanvasRef = (sourceId: string) => {
    if (connectedRefIds.has(sourceId)) {
      const targetEdges = edges.filter(
        (e) => e.source === sourceId && e.target === id && (e.targetHandle === 'ref_images' || !e.targetHandle)
      );
      if (targetEdges.length > 0) {
        canvasStore.onEdgesChange(targetEdges.map((e) => ({ id: e.id, type: 'remove' as const })));
      }
    } else {
      canvasStore.onConnect({
        source: sourceId,
        target: id,
        sourceHandle: 'image',
        targetHandle: 'ref_images',
      });
    }
  };

  return (
    <div
      className={`gravity-canvas-card group relative w-[304px] rounded-2xl border transition-all ${
        selected
          ? 'is-node-selected border-[var(--primary)] ring-2 ring-[var(--ring)]'
          : isFailed
            ? 'border-red-500/60'
            : 'hover:border-[var(--primary)]/60'
      } ${isRunning ? 'gravity-canvas-node-busy' : ''}`}
    >
      <Handle
        id="ref_images"
        type="target"
        position={Position.Left}
        style={{ top: '34%' }}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.image.border} ${PORT_COLORS.image.bg}`}
        title="输入：参考图（角色/场景一致性）"
      />
      <span
        style={{ top: '34%' }}
        className="gravity-canvas-port-badge gravity-port-hover-label pointer-events-none absolute -left-13 rounded-md px-1.5 py-0.5 text-[9px] font-medium text-purple-600 dark:text-purple-300"
      >
        参考图
      </span>

      <Handle
        id="prompt"
        type="target"
        position={Position.Left}
        style={{ top: '70%' }}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.text.border} ${PORT_COLORS.text.bg}`}
        title="输入：提示词"
      />
      <span
        style={{ top: '70%' }}
        className="gravity-canvas-port-badge gravity-port-hover-label pointer-events-none absolute -left-13 rounded-md px-1.5 py-0.5 text-[9px] font-medium text-amber-600 dark:text-amber-300"
      >
        提示词
      </span>

      <Handle
        id="image"
        type="source"
        position={Position.Right}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.image.border} ${PORT_COLORS.image.bg}`}
        title="输出：当前选中版本画面"
      />

      <div className="overflow-hidden rounded-2xl">
        <header className="flex h-8 items-center justify-between border-b border-[var(--gc-border)] bg-gradient-to-r from-purple-500/12 via-purple-500/[0.04] to-transparent px-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-purple-600 dark:text-purple-300" />
            <span className="truncate text-[11px] font-semibold tracking-tight text-[var(--gc-text)]">
              {cardData.snapshot?.name || '生图节点'}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[9.5px] tabular-nums">
            {upstream.imageUrls.length > 0 && (
              <span className="rounded-md bg-purple-500/15 px-1.5 py-0.5 font-medium text-purple-700 dark:text-purple-200">
                {upstream.imageUrls.length} 参考图
              </span>
            )}
            {checks && (
              <span
                className={checks.includes("需复核")?"rounded-md bg-amber-100 px-1.5 text-amber-900":"flex items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300"}
                title={checks}
              >
                <ShieldCheck className="h-2.5 w-2.5" />
                {checks.includes('需复核')?'需复核':'已检查'}
              </span>
            )}
          </div>
        </header>

        <div className="space-y-1.5 p-2">
          <div className="relative h-56 w-full overflow-hidden rounded-xl bg-[var(--gc-media-bg)] ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.08]">
            {imgSrc ? (
              <>
                <button type="button" aria-label="预览图片" className="nodrag block h-full w-full cursor-zoom-in" onClick={() => canvasStore.openLightbox(id, false)}>
                  <img src={imgSrc} alt={cardData.snapshot?.name || '生成图'} className="h-full w-full object-contain" />
                </button>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-black/45 via-black/10 to-transparent" />
                <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums text-white/95 backdrop-blur-sm">
                  {params.aspect_ratio || '9:16'}
                </span>
                {versions.length > 1 && (
                  <div className="nodrag absolute bottom-2 right-2 flex items-center gap-1 rounded-lg bg-black/55 p-0.5 backdrop-blur-md">
                    {versions.map((ver, idx) => (
                      <button
                        key={ver.id}
                        type="button"
                        onClick={() => canvasStore.setActiveNodeVersion(id, ver.id)}
                        className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums transition-colors ${
                          ver.id === activeVer?.id
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        V{idx + 1}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => canvasStore.openLightbox(id, true)}
                      className="rounded-md bg-purple-500/80 px-1.5 py-0.5 text-[9.5px] font-medium text-white hover:bg-purple-500"
                    >
                      对比
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => canvasStore.openCoverModal(id)}
                  className="nodrag absolute right-10 top-2 flex h-7 items-center gap-1 rounded-lg bg-black/60 px-2 text-[10px] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-purple-600 group-hover:opacity-100"
                  title="3:4 封面轻量加字排版（1:1 实时预览）"
                  aria-label="封面加字排版"
                >
                  <Type className="h-3 w-3" />
                  加字
                </button>
                <button
                  type="button"
                  onClick={() => canvasStore.openLightbox(id, false)}
                  className="nodrag absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-90 backdrop-blur-sm transition-opacity hover:bg-black/80 group-hover:opacity-100"
                  title="大图预览 / 抽卡对比（也可双击节点）"
                  aria-label="大图预览"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center text-[11px] text-[var(--gc-muted)]">
                <ImageIcon className="h-6 w-6 text-purple-500/50" />
                <div className="text-[10px]">点击选中展开底部悬浮创作栏</div>
                <div className="nodrag flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleUploadReference()}
                    className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-[10px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
                  >
                    <Upload className="h-3 w-3" />
                    上传参考图
                  </button>
                  <button
                    type="button"
                    onClick={() => canvasStore.selectOnlyNode(id)}
                    className="flex items-center gap-1 rounded-lg bg-[var(--primary-soft)] px-2 py-1 text-[10px] font-medium text-[var(--accent-foreground)]"
                  >
                    <Sparkles className="h-3 w-3" />
                    AI 生图
                  </button>
                </div>
              </div>
            )}
            {isRunning && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--gc-overlay-bg)] px-3 text-center backdrop-blur-[2px]">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--primary)]" />
                <span className="text-[11px] font-medium text-[var(--gc-text)]">{task?.label || '生图中…'}</span>
              </div>
            )}
            {isFailed && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-red-950/88 px-3.5 text-center text-white backdrop-blur-[2px]">
                <AlertCircle className="h-5 w-5 shrink-0 text-red-300" />
                <span className="line-clamp-4 text-[10.5px] leading-relaxed text-white/95">
                  {task?.error || '生图失败'}
                </span>
                <div className="nodrag mt-0.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleRun()}
                    className="rounded-lg bg-white/18 px-2.5 py-1 text-[10px] font-medium text-white transition-colors hover:bg-white/28"
                  >
                    重试生图
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseLocalFallback()}
                    className="flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-900 transition-colors hover:bg-white/90"
                  >
                    <Upload className="h-3 w-3" />
                    本地图补位
                  </button>
                </div>
              </div>
            )}
          </div>

          {!isSingleSelected && (params.prompt || '').trim() && (
            <p className="line-clamp-1 px-1 text-[10.5px] leading-relaxed text-[var(--gc-muted)]">
              {params.prompt}
            </p>
          )}
        </div>
      </div>

      {/* LibTV Floating Bottom Creation Composer */}
      <NodeToolbar
        isVisible={isSingleSelected}
        position={Position.Bottom}
        offset={12}
        className="z-50"
      >
        <div
          aria-label="生图悬浮创作栏"
          className="gravity-libtv-composer gravity-canvas-panel nodrag nopan nowheel w-[448px] space-y-2 rounded-2xl p-2.5"
        >
          <PresetPillBar
            categories={['style', 'palette', 'composition']}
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
            {/* Upward floating sub-popovers for 画布参考 / 预设提示词 */}
            {subTool === 'refs' && (
              <div className="gravity-libtv-subpopover is-floating gravity-canvas-panel rounded-2xl p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[var(--gc-text)]">选择画布中的图片作为参考图</span>
                  <span className="text-[10px] text-[var(--gc-muted)]">已接入 {connectedRefIds.size} 张</span>
                </div>
                {imageSources.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-[var(--gc-muted)]">
                    画布暂无可用图片节点，可点击「+ 上传」导入参考图
                  </div>
                ) : (
                  <div className="grid max-h-44 grid-cols-3 gap-1.5 overflow-y-auto">
                    {imageSources.map(({ node, imgUrl }) => {
                      const linked = connectedRefIds.has(node.id);
                      const src = toPreviewSrc(imgUrl);
                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => toggleCanvasRef(node.id)}
                          className={`overflow-hidden rounded-lg border text-left transition-all ${
                            linked
                              ? 'border-[var(--primary)] ring-1 ring-[var(--primary)]'
                              : 'border-[var(--gc-border)] hover:border-[var(--primary)]/50'
                          }`}
                        >
                          <div className="h-14 w-full bg-[var(--gc-media-bg)]">
                            {src && <img src={src} alt="" className="h-full w-full object-cover" />}
                          </div>
                          <div className="truncate px-1.5 py-1 text-[10px] text-[var(--gc-text)]">
                            {linked ? '✓ ' : ''}
                            {node.data?.snapshot?.name || '图片'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {subTool === 'starters' && (
              <div className="gravity-libtv-subpopover is-floating gravity-canvas-panel rounded-2xl p-2.5">
                <div className="mb-1.5 text-[11px] font-semibold text-[var(--gc-text)]">预设提示词模板</div>
                <div className="space-y-1">
                  {IMAGE_PROMPT_STARTERS.map((st) => (
                    <button
                      key={st.label}
                      type="button"
                      onClick={() => {
                        updateParam({ prompt: st.text });
                        setSubTool(null);
                      }}
                      className="w-full rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-2 text-left transition-colors hover:border-[var(--primary)]"
                    >
                      <div className="text-[11px] font-medium text-[var(--gc-text)]">{st.label}</div>
                      <div className="mt-0.5 line-clamp-1 text-[10px] text-[var(--gc-muted)]">{st.text}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Composer Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleUploadReference()}
                className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
              >
                <Upload className="h-3 w-3" />
                + 上传
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetCat(null);
                  setSubTool((prev) => (prev === 'refs' ? null : 'refs'));
                }}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  subTool === 'refs' || connectedRefIds.size > 0
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)] hover:border-[var(--primary)]'
                }`}
              >
                <Link2 className="h-3 w-3" />
                画布参考{connectedRefIds.size > 0 ? ` (${connectedRefIds.size})` : ''}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetCat(null);
                  setSubTool((prev) => (prev === 'starters' ? null : 'starters'));
                }}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  subTool === 'starters'
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)] hover:border-[var(--primary)]'
                }`}
              >
                <Wand2 className="h-3 w-3" />
                预设提示词
              </button>
            </div>

            <textarea
              value={params.prompt ?? ''}
              onChange={(e) => updateParam({ prompt: e.target.value })}
              rows={3}
              placeholder="描述你想要生成的画面，可点击上方风格/配色/构图预设或连入上游提示词卡…"
              className="gravity-canvas-field w-full resize-none p-2 text-xs leading-relaxed"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <select
                  aria-label="图片模型"
                  value={params.model || IMAGE_MODELS[0]?.id || 'image-01'}
                  onChange={(e) => updateParam({ model: e.target.value })}
                  className="gravity-canvas-field min-w-0 flex-1 px-2 py-1 text-[11px]"
                >
                  {IMAGE_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="画面比例"
                  value={params.aspect_ratio || '9:16'}
                  onChange={(e) => updateParam({ aspect_ratio: e.target.value })}
                  className="gravity-canvas-field w-[82px] px-2 py-1 text-[11px]"
                >
                  {['9:16', '3:4', '16:9', '1:1', '4:3'].map((r) => (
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
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] shadow-sm transition-opacity hover:opacity-90 disabled:opacity-45"
              >
                {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {versions.length > 0 ? `再抽一张 (V${versions.length + 1})` : '生成画面'}
              </button>
            </div>
          </div>
        </div>
      </NodeToolbar>
    </div>
  );
}

export function SequenceGridNode(props: NodeProps) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute -top-2.5 right-3 z-10 flex items-center gap-1 rounded-full bg-indigo-600 px-2 py-0.5 text-[9px] font-semibold text-white shadow">
        <Grid2x2 className="h-2.5 w-2.5" />
        2×2 四宫格
      </div>
      <ImageGenNode {...props} />
    </div>
  );
}

