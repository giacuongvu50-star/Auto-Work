import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clapperboard,
  Film,
  Grid2x2,
  Image as ImageIcon,
  Layers,
  Mic,
  Play,
  SkipForward,
  X,
} from 'lucide-react';
import {
  buildCanvasExecutionPlan,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasRunStage,
} from '@gravity/core';

interface CanvasRunConfirmModalProps {
  open: boolean;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  selectedNodeIds: string[];
  initialStage?: CanvasRunStage;
  onClose: () => void;
  onConfirm: (opts: { forceRerun: boolean; onlyNodeIds?: string[] }) => void;
}

export function CanvasRunConfirmModal({
  open,
  nodes,
  edges,
  selectedNodeIds,
  initialStage = 'all',
  onClose,
  onConfirm,
}: CanvasRunConfirmModalProps) {
  const [stage, setStage] = useState<CanvasRunStage>(initialStage);
  const [forceRerun, setForceRerun] = useState(false);

  useEffect(() => {
    if (open) {
      setStage(initialStage);
      setForceRerun(false);
    }
  }, [open, initialStage]);

  const hasSelection = selectedNodeIds.length > 0;
  const effectiveStage: CanvasRunStage = stage === 'selected' && !hasSelection ? 'all' : stage;

  const plan = useMemo(
    () =>
      buildCanvasExecutionPlan(nodes, edges, {
        stage: effectiveStage,
        selectedNodeIds,
        forceRerun,
      }),
    [nodes, edges, effectiveStage, selectedNodeIds, forceRerun]
  );

  if (!open) return null;

  const totalToRun = plan.runnableNodeIds.length;

  return createPortal(
    <div
      className="fixed inset-0 z-[125] flex items-center justify-center bg-[var(--gc-backdrop)] p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="canvas-run-confirm-title"
        className="gravity-canvas-panel flex w-full max-w-lg flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-[var(--gc-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
              <Play className="h-3.5 w-3.5 fill-current" />
            </span>
            <div>
              <h3 id="canvas-run-confirm-title" className="text-sm font-semibold text-[var(--gc-text)]">
                执行范围与消耗确认
              </h3>
              <p className="text-[11px] text-[var(--gc-muted)]">
                确认本次即将触发的模型任务，可先只跑生图阶段择优后再生成视频
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭执行确认"
            className="rounded-lg p-1.5 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-4 p-5">
          {/* 范围切换 */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-[var(--gc-text-secondary)]">执行范围</div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setStage('all')}
                className={`rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                  effectiveStage === 'all'
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--gc-text)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)] hover:border-[var(--primary)]/50'
                }`}
              >
                <div>全部待执行</div>
                <div className="mt-0.5 text-[10px] font-normal text-[var(--gc-muted)]">全链路自动跑完</div>
              </button>
              <button
                type="button"
                onClick={() => setStage('images_only')}
                className={`rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                  effectiveStage === 'images_only'
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--gc-text)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)] hover:border-[var(--primary)]/50'
                }`}
              >
                <div>仅生图阶段</div>
                <div className="mt-0.5 text-[10px] font-normal text-[var(--gc-muted)]">先抽图再决定生视频</div>
              </button>
              <button
                type="button"
                disabled={!hasSelection}
                onClick={() => setStage('selected')}
                className={`rounded-xl border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  effectiveStage === 'selected'
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--gc-text)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)] hover:border-[var(--primary)]/50'
                }`}
              >
                <div>选中及下游</div>
                <div className="mt-0.5 text-[10px] font-normal text-[var(--gc-muted)]">
                  {hasSelection ? `已选 ${selectedNodeIds.length} 节点` : '请先选中节点'}
                </div>
              </button>
            </div>
          </div>

          {/* 本次预计消耗清单 */}
          <div className="space-y-2 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--gc-text)]">
              <span>本次将触发的任务清单</span>
              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                共 {totalToRun} 个节点
              </span>
            </div>

            {totalToRun === 0 ? (
              <div className="flex items-center gap-2 py-2 text-xs text-[var(--gc-muted)]">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>当前范围内所有节点都已有产物，勾选下方「强制重跑」可重新生成。</span>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 pt-1">
                {plan.counts.image > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/25 bg-purple-500/10 px-2.5 py-1 text-xs font-medium text-purple-700 dark:text-purple-200">
                    <ImageIcon className="h-3.5 w-3.5" />
                    生图 {plan.counts.image} 张
                  </span>
                )}
                {plan.counts.grid > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-200">
                    <Grid2x2 className="h-3.5 w-3.5" />
                    四宫格 {plan.counts.grid} 张
                  </span>
                )}
                {plan.counts.video > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-200">
                    <Film className="h-3.5 w-3.5" />
                    视频 {plan.counts.video} 段（约 {plan.counts.videoSeconds}s）
                  </span>
                )}
                {plan.counts.audio > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-700 dark:text-cyan-200">
                    <Mic className="h-3.5 w-3.5" />
                    配音 {plan.counts.audio} 段
                  </span>
                )}
                {plan.counts.finalCut > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-200">
                    <Clapperboard className="h-3.5 w-3.5" />
                    本地合并成片（免费）
                  </span>
                )}
              </div>
            )}

            {plan.skippedCompletedCount > 0 && (
              <div className="flex items-center gap-1.5 pt-1 text-[11px] text-[var(--gc-muted)]">
                <SkipForward className="h-3.5 w-3.5 text-emerald-500" />
                <span>已自动跳过 {plan.skippedCompletedCount} 个已有产物的完成节点，避免重复消耗</span>
              </div>
            )}

            {plan.layers.length > 0 && (
              <div className="mt-2 space-y-1 border-t border-[var(--gc-border)] pt-2">
                {plan.layers.map((layer) => (
                  <div
                    key={layer.label}
                    className="flex items-center justify-between text-[11px] text-[var(--gc-text-secondary)]"
                  >
                    <span className="flex items-center gap-1.5">
                      <Layers className="h-3 w-3 text-[var(--gc-muted)]" />
                      {layer.label}
                    </span>
                    <span className="font-medium">{layer.count} 节点</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--gc-text-secondary)]">
            <input
              type="checkbox"
              checked={forceRerun}
              onChange={(e) => setForceRerun(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--primary)]"
            />
            <span>强制重跑已有结果的节点（生成新抽卡版本）</span>
          </label>
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-[var(--gc-border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--gc-text)] hover:bg-[var(--gc-hover)]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={totalToRun === 0}
            onClick={() => {
              onConfirm({
                forceRerun,
                onlyNodeIds: effectiveStage === 'all' ? undefined : plan.runnableNodeIds,
              });
              onClose();
            }}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-emerald-500 disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            开始执行（{totalToRun} 个节点）
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
