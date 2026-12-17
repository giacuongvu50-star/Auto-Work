import { createPortal } from 'react-dom';
import { Copy, Crop, Play, Scissors, Sparkles, Trash2, Volume2 } from 'lucide-react';
import { getNodeVideoUrl, type CanvasNodeRecord } from '@gravity/core';
import { canvasStore, useCanvasSelector, type FlowCanvasNode } from './canvasStore';

export function NodeContextMenu({
  node,
  x,
  y,
  onClose,
}: {
  node: FlowCanvasNode;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const isContent = node.type !== 'GroupFrame' && node.type !== 'StickyNote';
  const hasReadyVideo = Boolean(getNodeVideoUrl(node as unknown as CanvasNodeRecord));

  return createPortal(
    <div
      style={{ left: Math.min(x, window.innerWidth - 210), top: Math.min(y, window.innerHeight - 320) }}
      className="gravity-canvas-panel fixed z-[130] w-52 overflow-hidden rounded-xl py-1 text-xs"
      onMouseLeave={onClose}
    >
      {isContent && canvasId && (
        <>
          <button
            type="button"
            onClick={async () => {
              onClose();
              await canvasStore.flushSave();
              const res = await window.gravity.canvas.runFromNode(canvasId, node.id);
              canvasStore.showToast(`已启动局部下游重跑（影响 ${res.affectedNodeIds.length} 节点）`, 'info');
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-emerald-600 hover:bg-emerald-500/10"
          >
            <Play className="h-3.5 w-3.5" />
            从此节点向下游重跑
          </button>
          <button
            type="button"
            onClick={async () => {
              onClose();
              await canvasStore.flushSave();
              void window.gravity.canvas.runNode(canvasId, node.id);
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--gc-text)] hover:bg-[var(--gc-hover)]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--primary)]" />
            单独重跑此节点
          </button>
          <div className="my-1 h-px bg-[var(--gc-border)]" />
        </>
      )}
      {hasReadyVideo && (
        <>
          <button
            type="button"
            onClick={() => {
              onClose();
              canvasStore.openMediaTool('trim', node.id);
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--gc-text)] hover:bg-[var(--gc-hover)]"
          >
            <Scissors className="h-3.5 w-3.5 text-[var(--primary)]" />
            单镜精准裁剪
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              canvasStore.openMediaTool('crop', node.id);
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--gc-text)] hover:bg-[var(--gc-hover)]"
          >
            <Crop className="h-3.5 w-3.5 text-[var(--primary)]" />
            画幅比例裁切
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              canvasStore.openMediaTool('extract-audio', node.id);
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--gc-text)] hover:bg-[var(--gc-hover)]"
          >
            <Volume2 className="h-3.5 w-3.5 text-cyan-600" />
            提取独立音轨
          </button>
          <div className="my-1 h-px bg-[var(--gc-border)]" />
        </>
      )}
      <button
        type="button"
        onClick={() => {
          onClose();
          canvasStore.duplicateNodes([node]);
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--gc-text)] hover:bg-[var(--gc-hover)]"
      >
        <Copy className="h-3.5 w-3.5 text-[var(--gc-muted)]" />
        复制卡片
      </button>
      <button
        type="button"
        onClick={() => {
          onClose();
          canvasStore.deleteNodesByIds([node.id]);
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-red-500 hover:bg-red-500/10"
      >
        <Trash2 className="h-3.5 w-3.5" />
        从画布移除
      </button>
    </div>,
    document.body
  );
}

