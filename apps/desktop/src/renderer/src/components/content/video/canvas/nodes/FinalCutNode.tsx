import { Handle, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Clapperboard,
  Download,
  Link2,
  Loader2,
  Play,
  Scissors,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  getActiveNodeVersion,
  PORT_COLORS,
  type CanvasNodeData,
  type CanvasReelTransition,
} from '@gravity/core';
import { canvasStore, useCanvasSelector } from '../canvasStore';
import { toPreviewSrc, useIsSingleSelected, useUpstream } from './nodeShared';

const FINAL_TRANSITIONS: Array<{ value: CanvasReelTransition; label: string }> = [
  { value: 'none', label: '硬切' },
  { value: 'dissolve', label: '平滑叠化' },
  { value: 'fade', label: '黑场淡入淡出' },
  { value: 'wipeleft', label: '左滑擦除' },
];

export function FinalCutNode({ id, data, selected }: NodeProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const isSingleSelected = useIsSingleSelected(selected);
  const upstream = useUpstream(id);
  const cardData = (data ?? {}) as CanvasNodeData;
  const task = cardData.task;
  const activeVer = getActiveNodeVersion({
    id,
    type: 'FinalCutNode',
    position: { x: 0, y: 0 },
    data: cardData,
  });

  const isRunning = task?.status === 'running' || task?.status === 'queued';
  const isFailed = task?.status === 'failed';
  const finalPath = activeVer?.url || cardData.snapshot?.media_url || null;
  const posterSrc = toPreviewSrc(activeVer?.thumbnail_url || cardData.snapshot?.thumbnail_url);
  const duration = activeVer?.duration ?? cardData.snapshot?.duration ?? null;
  const clipCount = cardData.snapshot?.clip_count ?? upstream.videoUrls.length;
  const transition: CanvasReelTransition = cardData.params?.transition ?? 'dissolve';

  const handleSynthesize = async () => {
    if (!canvasId || isRunning) return;
    await canvasStore.flushSave();
    try {
      const res = await window.gravity.canvas.exportReel(canvasId, {
        clipPaths: upstream.videoUrls.length > 0 ? upstream.videoUrls : undefined,
        audioPaths: upstream.audioUrls,
        aspectRatio: cardData.params?.aspect_ratio || 'auto',
        transition,
        targetFinalNodeId: id,
      });
      canvasStore.showToast(`已合成完整成片（${res.clipCount} 镜 · ${res.durationSeconds}s）`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '合并成片失败', 'error');
    }
  };

  const handleDeliverReview = async () => {
    if (!canvasId || !finalPath) return;
    try {
      await window.gravity.canvas.deliverToReview(canvasId, {
        title: cardData.snapshot?.name || canvasStore.getState().name,
      });
      canvasStore.showToast('已送入 Gravity 内容审核中心，可前往审核并发布', 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '送审失败', 'error');
    }
  };

  return (
    <div
      className={`gravity-canvas-card group relative w-[336px] rounded-2xl border transition-all ${
        selected
          ? 'is-node-selected border-emerald-500 ring-2 ring-emerald-500/25'
          : isFailed
            ? 'border-red-500/60'
            : 'hover:border-emerald-500/60'
      } ${isRunning ? 'gravity-canvas-node-busy' : ''}`}
    >
      <Handle
        id="clips"
        type="target"
        position={Position.Left}
        style={{ top: '34%' }}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.video.border} ${PORT_COLORS.video.bg}`}
        title="输入：串联多个视频镜头"
      />
      <span
        style={{ top: '34%' }}
        className="gravity-canvas-port-badge gravity-port-hover-label pointer-events-none absolute -left-13 rounded-md px-1.5 py-0.5 text-[9px] font-medium text-rose-500 dark:text-rose-300"
      >
        镜头流
      </span>

      <Handle
        id="ref_audio"
        type="target"
        position={Position.Left}
        style={{ top: '66%' }}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.audio.border} ${PORT_COLORS.audio.bg}`}
        title="输入：可选背景音乐/音轨"
      />
      <span
        style={{ top: '66%' }}
        className="gravity-canvas-port-badge gravity-port-hover-label pointer-events-none absolute -left-12 rounded-md px-1.5 py-0.5 text-[9px] font-medium text-cyan-600 dark:text-cyan-300"
      >
        音轨
      </span>

      <div className="overflow-hidden rounded-2xl">
        <header className="flex h-8 items-center justify-between border-b border-[var(--gc-border)] bg-gradient-to-r from-emerald-500/14 via-emerald-500/[0.05] to-transparent px-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Clapperboard className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span className="truncate text-[11px] font-semibold tracking-tight text-[var(--gc-text)]">
              {cardData.snapshot?.name || '最终成片交付'}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[9.5px] tabular-nums">
            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
              {clipCount} 镜
            </span>
            {duration ? (
              <span className="rounded-md bg-[var(--gc-card-soft)] px-1.5 py-0.5 text-[var(--gc-text-secondary)]">
                {duration}s
              </span>
            ) : null}
          </div>
        </header>

        <div className="space-y-1.5 p-2">
          <div className="relative h-56 w-full overflow-hidden rounded-xl bg-[var(--gc-media-bg)] ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.08]">
            {posterSrc ? (
              <img src={posterSrc} alt="最终成片封面" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-[11px] text-[var(--gc-muted)]">
                <Clapperboard className="h-6 w-6 text-emerald-500/60" />
                <span>串联视频镜头节点，一键合并为单一 MP4 并送审发布</span>
              </div>
            )}

            {finalPath && !isRunning && (
              <>
                <span className="absolute left-2 top-2 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                  已合成 · MP4
                </span>
                <button
                  type="button"
                  onClick={() => canvasStore.openLightbox(id, false)}
                  className="nodrag nopan absolute inset-0 flex items-center justify-center text-white group/play"
                  title="在画布中播放" aria-label="预览视频"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600/95 shadow-xl transition-transform group-hover/play:scale-110"><Play className="ml-0.5 h-5 w-5 fill-current" /></span>
                </button>
              </>
            )}

            {isRunning && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--gc-overlay-bg)] px-3 text-center backdrop-blur-[2px]">
                <Loader2 className="h-5 w-5 animate-spin text-emerald-500" />
                <span className="text-[11px] font-medium text-[var(--gc-text)]">{task?.label || '正在合并最终成片…'}</span>
              </div>
            )}

            {isFailed && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-600/90 px-3 text-center text-white">
                <AlertCircle className="h-5 w-5" />
                <span className="line-clamp-3 text-[10px]">{task?.error || '合成失败'}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Floating Final Cut Control Bar */}
      <NodeToolbar isVisible={isSingleSelected} position={Position.Bottom} offset={12} className="z-50">
        <div
          aria-label="成片剪辑悬浮控制栏"
          className="gravity-libtv-composer gravity-canvas-panel nodrag nopan nowheel w-[448px] space-y-2 rounded-2xl p-2.5"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const added = canvasStore.connectAllVideosToFinalCut(id);
                canvasStore.showToast(
                  added > 0 ? `已自动接入 ${added} 条视频镜头` : '画布中的视频镜头已全部接入',
                  added > 0 ? 'success' : 'info'
                );
              }}
              className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-emerald-500"
            >
              <Link2 className="h-3 w-3 text-emerald-600" />
              一键接入全部视频
            </button>
            <select
              aria-label="成片转场"
              value={transition}
              onChange={(e) =>
                canvasStore.updateNodeData(id, (prev) => ({
                  ...prev,
                  params: { ...prev.params, transition: e.target.value as CanvasReelTransition },
                }))
              }
              className="gravity-canvas-field px-2 py-1 text-[11px]"
            >
              {FINAL_TRANSITIONS.map((t) => (
                <option key={t.value} value={t.value}>
                  转场：{t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => canvasStore.setReelModalOpen(true)}
              className="ml-auto flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-emerald-500"
            >
              <Scissors className="h-3 w-3 text-emerald-600" />
              精细剪辑
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleSynthesize()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {finalPath ? '重新合并成片' : '合并最终成片'}
            </button>
            {finalPath && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void window.gravity.canvas.exportFile(
                      finalPath,
                      `${cardData.snapshot?.name || '最终成片'}.mp4`
                    )
                  }
                  className="flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-600 hover:bg-emerald-500/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  另存
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeliverReview()}
                  className="flex items-center gap-1 rounded-xl bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
                >
                  <Send className="h-3 w-3" />
                  送入审核
                </button>
              </>
            )}
          </div>
        </div>
      </NodeToolbar>
    </div>
  );
}

