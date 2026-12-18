import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  Bot,
  CheckCircle2,
  Circle,
  Clapperboard,
  Copy,
  Film,
  Frame,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquare,
  PanelRightClose,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  getActiveNodeVersion,
  getNodeImageUrl,
  getNodeVideoUrl,
  type CanvasNodeRecord,
} from '@gravity/core';
import { fileUrl } from '@/lib/fileUrl';
import { CanvasAgentChatPanel } from './CanvasAgentChatPanel';
import { DirectorAgentPanel } from './DirectorAgentModal';
import { canvasStore, useCanvasSelector, type FlowCanvasNode } from './canvasStore';

export type StudioDockTab = 'director' | 'inspector';
export type StudioDirectorMode = 'chat' | 'blueprint';

export interface CanvasStudioDockProps {
  open: boolean;
  activeTab: StudioDockTab;
  directorMode?: StudioDirectorMode;
  onChangeDirectorMode?: (mode: StudioDirectorMode) => void;
  onChangeTab: (tab: StudioDockTab) => void;
  onClose: () => void;
  onFocusNode: (nodeId: string) => void;
  onAppliedPlan: () => void;
  onRunAll: () => void;
  onOpenReelEditor: () => void;
  onAutoLayout: () => void;
  onSaveTemplate: () => void;
  onQuickAdd: (type: 'ImageGenNode' | 'VideoGenNode') => void;
}

function toPreviewSrc(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (/^(https?:|data:|blob:|file:)/i.test(pathOrUrl)) return pathOrUrl;
  return fileUrl(pathOrUrl);
}

export function CanvasStudioDock({
  open,
  activeTab,
  directorMode: controlledDirectorMode,
  onChangeDirectorMode,
  onChangeTab,
  onClose,
  onFocusNode,
  onAppliedPlan,
  onRunAll,
  onOpenReelEditor,
  onAutoLayout,
  onSaveTemplate,
  onQuickAdd,
}: CanvasStudioDockProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const nodes = useCanvasSelector((s) => s.nodes);
  const edges = useCanvasSelector((s) => s.edges);
  const [internalDirectorMode, setInternalDirectorMode] = useState<StudioDirectorMode>('chat');
  const directorMode = controlledDirectorMode ?? internalDirectorMode;
  const setDirectorMode = (next: StudioDirectorMode) => {
    setInternalDirectorMode(next);
    onChangeDirectorMode?.(next);
  };

  const selectedNodes = useMemo(
    () => nodes.filter((n) => n.selected),
    [nodes]
  );
  const selectedNode: FlowCanvasNode | null = selectedNodes.length === 1 ? selectedNodes[0] : null;

  const stats = useMemo(() => {
    let promptCount = 0;
    let imageCount = 0;
    let imageReady = 0;
    let videoCount = 0;
    let videoReady = 0;
    let audioCount = 0;
    let finalReady = 0;

    for (const n of nodes) {
      const rec = n as unknown as CanvasNodeRecord;
      if (n.type === 'PromptCard') promptCount += 1;
      if (n.type === 'ImageGenNode' || n.type === 'SequenceGridNode' || n.type === 'ImageCard' || (n.type === 'AssetCard' && !n.data?.websiteReference)) {
        imageCount += 1;
        if (getNodeImageUrl(rec)) imageReady += 1;
      }
      if (n.type === 'VideoGenNode' || n.type === 'VideoCard') {
        videoCount += 1;
        if (getNodeVideoUrl(rec)) videoReady += 1;
      }
      if (n.type === 'AudioCard') audioCount += 1;
      if (n.type === 'FinalCutNode' && getNodeVideoUrl(rec)) finalReady += 1;
    }

    return { promptCount, imageCount, imageReady, videoCount, videoReady, audioCount, finalReady };
  }, [nodes]);

  const connections = useMemo(() => {
    if (!selectedNode) return { upstream: [] as FlowCanvasNode[], downstream: [] as FlowCanvasNode[] };
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const upIds = new Set(edges.filter((e) => e.target === selectedNode.id).map((e) => e.source));
    const downIds = new Set(edges.filter((e) => e.source === selectedNode.id).map((e) => e.target));
    const upstream = Array.from(upIds)
      .map((id) => nodeMap.get(id))
      .filter((n): n is FlowCanvasNode => Boolean(n));
    const downstream = Array.from(downIds)
      .map((id) => nodeMap.get(id))
      .filter((n): n is FlowCanvasNode => Boolean(n));
    return { upstream, downstream };
  }, [selectedNode, nodes, edges]);

  if (!open) return null;

  const selectedRecord = selectedNode ? (selectedNode as unknown as CanvasNodeRecord) : null;
  const activeVersion = selectedRecord ? getActiveNodeVersion(selectedRecord) : null;
  const selectedImg = selectedRecord ? toPreviewSrc(getNodeImageUrl(selectedRecord)) : null;
  const selectedVideo = selectedRecord ? getNodeVideoUrl(selectedRecord) : null;
  const selectedVersions = selectedNode?.data?.versions ?? [];
  const isRunnableSelected =
    selectedNode !== null && selectedNode.type !== 'GroupFrame' && selectedNode.type !== 'StickyNote';

  return (
    <aside
      aria-label="右侧协作停靠栏"
      className="gravity-studio-dock flex h-full w-[332px] shrink-0 flex-col overflow-hidden"
    >
      {/* Dock Header + Tab Switcher */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--gc-border)] px-3 py-2.5">
        <div className="flex flex-1 items-center gap-1 rounded-xl bg-[var(--gc-card-soft)] p-1">
          <button
            type="button"
            onClick={() => onChangeTab('director')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'director'
                ? 'bg-[var(--gc-card-bg)] text-[var(--primary)] shadow-sm'
                : 'text-[var(--gc-text-secondary)] hover:text-[var(--gc-text)]'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            AI 导演
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('inspector')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'inspector'
                ? 'bg-[var(--gc-card-bg)] text-[var(--primary)] shadow-sm'
                : 'text-[var(--gc-text-secondary)] hover:text-[var(--gc-text)]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            属性检视
            {selectedNodes.length > 0 && (
              <span className="rounded-full bg-[var(--primary-soft)] px-1.5 text-[10px] font-semibold text-[var(--primary)]">
                {selectedNodes.length}
              </span>
            )}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="收起右侧栏"
          aria-label="收起右侧栏"
          className="rounded-lg p-1.5 text-[var(--gc-muted)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </header>

      {/* Live Canvas Stats Strip */}
      <div className="grid shrink-0 grid-cols-4 gap-1.5 border-b border-[var(--gc-border)] bg-[var(--gc-card-soft)]/70 px-3 py-2 text-center">
        <div className="rounded-lg bg-[var(--gc-card-bg)] px-1.5 py-1">
          <div className="text-[10px] text-[var(--gc-muted)]">画面</div>
          <div className="text-xs font-semibold text-purple-600">{stats.imageCount}</div>
        </div>
        <div className="rounded-lg bg-[var(--gc-card-bg)] px-1.5 py-1">
          <div className="text-[10px] text-[var(--gc-muted)]">视频</div>
          <div className="text-xs font-semibold text-rose-500">{stats.videoCount}</div>
        </div>
        <div className="rounded-lg bg-[var(--gc-card-bg)] px-1.5 py-1">
          <div className="text-[10px] text-[var(--gc-muted)]">音频</div>
          <div className="text-xs font-semibold text-cyan-600">{stats.audioCount}</div>
        </div>
        <div className="rounded-lg bg-[var(--gc-card-bg)] px-1.5 py-1">
          <div className="text-[10px] text-[var(--gc-muted)]">成片</div>
          <div className="text-xs font-semibold text-emerald-600">{stats.finalReady}</div>
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3.5">
        {activeTab === 'director' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            {/* Quick Canvas Actions */}
            <div className="grid shrink-0 grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={onRunAll}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 py-1.5 text-[11px] font-medium text-emerald-600 transition-colors hover:bg-emerald-500/20"
              >
                <Play className="h-3 w-3 fill-current" />
                全自动执行
              </button>
              <button
                type="button"
                onClick={onOpenReelEditor}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] py-1.5 text-[11px] font-medium text-[var(--gc-text)] transition-colors hover:border-[var(--primary)]"
              >
                <Clapperboard className="h-3 w-3 text-emerald-600" />
                成片轻剪辑
              </button>
              <button
                type="button"
                onClick={onAutoLayout}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] py-1.5 text-[11px] font-medium text-[var(--gc-text)] transition-colors hover:border-[var(--primary)]"
              >
                <LayoutGrid className="h-3 w-3 text-[var(--primary)]" />
                整理布局
              </button>
              <button
                type="button"
                onClick={onSaveTemplate}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] py-1.5 text-[11px] font-medium text-[var(--gc-text)] transition-colors hover:border-[var(--primary)]"
              >
                <BookmarkPlus className="h-3 w-3 text-[var(--primary)]" />
                存为模板
              </button>
            </div>

            {/* Dual Mode Switcher: 多轮对话 / 一键分镜规划 */}
            <div className="flex shrink-0 items-center gap-1 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-1">
              <button
                type="button"
                onClick={() => setDirectorMode('chat')}
                className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1 text-[11px] font-medium transition-colors ${
                  directorMode === 'chat'
                    ? 'bg-[var(--gc-card-bg)] text-[var(--primary)] shadow-sm'
                    : 'text-[var(--gc-text-secondary)] hover:text-[var(--gc-text)]'
                }`}
              >
                <MessageSquare className="h-3 w-3" />
                多轮对话
              </button>
              <button
                type="button"
                onClick={() => setDirectorMode('blueprint')}
                className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1 text-[11px] font-medium transition-colors ${
                  directorMode === 'blueprint'
                    ? 'bg-[var(--gc-card-bg)] text-[var(--primary)] shadow-sm'
                    : 'text-[var(--gc-text-secondary)] hover:text-[var(--gc-text)]'
                }`}
              >
                <Wand2 className="h-3 w-3" />
                一键分镜规划
              </button>
            </div>

            {directorMode === 'chat' ? (
              <CanvasAgentChatPanel onFocusNode={onFocusNode} onAppliedPlan={onAppliedPlan} />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                <DirectorAgentPanel onApplied={onAppliedPlan} />
              </div>
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            {selectedNode ? (
          <div className="space-y-3.5">
            {/* Selected Node Header */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-[var(--gc-muted)]">
                <span>节点名称</span>
                <span className="font-mono">{selectedNode.type}</span>
              </div>
              <input
                value={selectedNode.data?.snapshot?.name || ''}
                onChange={(e) =>
                  canvasStore.updateNodeData(selectedNode.id, (prev) => ({
                    ...prev,
                    snapshot: { ...prev.snapshot, name: e.target.value },
                  }))
                }
                placeholder="未命名节点"
                className="gravity-canvas-field w-full px-2.5 py-1.5 text-xs font-medium"
              />
            </div>

            {/* Preview Box */}
            {(selectedImg || selectedVideo) && (
              <div className="relative overflow-hidden rounded-xl border border-[var(--gc-border)] bg-[var(--gc-media-bg)]">
                {selectedVideo ? (
                  <video key={selectedVideo} src={toPreviewSrc(selectedVideo) ?? undefined}
                    poster={selectedImg ?? undefined} controls playsInline preload="metadata"
                    aria-label="节点视频预览" className="max-h-72 w-full object-contain" />
                ) : selectedImg ? (
                  <img src={selectedImg} alt="节点预览" className="h-36 w-full object-contain" />
                ) : (
                  <div className="flex h-28 items-center justify-center text-[var(--gc-muted)]">
                    <Film className="h-6 w-6" />
                  </div>
                )}
                {selectedVideo && (
                  <button
                    type="button"
                    onClick={() => canvasStore.openLightbox(selectedNode.id, false)}
                    className="absolute top-2 right-2 flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1 text-[10px] font-medium text-white backdrop-blur-sm hover:bg-black/85"
                  >
                    <Play className="h-3 w-3" />
                    放大预览
                  </button>
                )}
              </div>
            )}

            {/* Version Switcher */}
            {selectedVersions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--gc-text-secondary)]">
                  抽卡版本 ({selectedVersions.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedVersions.map((ver, idx) => (
                    <button
                      key={ver.id}
                      type="button"
                      onClick={() => canvasStore.setActiveNodeVersion(selectedNode.id, ver.id)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                        ver.id === activeVersion?.id
                          ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                          : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-muted)] hover:text-[var(--gc-text)]'
                      }`}
                    >
                      V{idx + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Connections */}
            <div className="space-y-2 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-2.5">
              <div>
                <div className="mb-1 text-[10px] font-medium text-[var(--gc-muted)]">
                  上游输入 ({connections.upstream.length})
                </div>
                {connections.upstream.length === 0 ? (
                  <div className="text-[10px] text-[var(--gc-muted)]">暂无上游连线</div>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {connections.upstream.map((up) => (
                      <button
                        key={up.id}
                        type="button"
                        onClick={() => onFocusNode(up.id)}
                        className="rounded-md border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-0.5 text-[10px] text-[var(--gc-text)] hover:border-[var(--primary)]"
                      >
                        {up.data?.snapshot?.name || up.type}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="h-px bg-[var(--gc-border)]" />
              <div>
                <div className="mb-1 text-[10px] font-medium text-[var(--gc-muted)]">
                  下游去向 ({connections.downstream.length})
                </div>
                {connections.downstream.length === 0 ? (
                  <div className="text-[10px] text-[var(--gc-muted)]">暂无下游连线</div>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {connections.downstream.map((down) => (
                      <button
                        key={down.id}
                        type="button"
                        onClick={() => onFocusNode(down.id)}
                        className="flex items-center gap-0.5 rounded-md border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-0.5 text-[10px] text-[var(--gc-text)] hover:border-[var(--primary)]"
                      >
                        <ArrowRight className="h-2.5 w-2.5 text-[var(--gc-muted)]" />
                        {down.data?.snapshot?.name || down.type}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Quick Execution & Manage */}
            <div className="space-y-2">
              {isRunnableSelected && canvasId && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await canvasStore.flushSave();
                      void window.gravity.canvas.runNode(canvasId, selectedNode.id);
                    }}
                    className="flex items-center justify-center gap-1 rounded-xl bg-[var(--primary)] py-2 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    单跑此节点
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await canvasStore.flushSave();
                      const res = await window.gravity.canvas.runFromNode(canvasId, selectedNode.id);
                      canvasStore.showToast(
                        `已启动局部下游重跑（影响 ${res.affectedNodeIds.length} 节点）`,
                        'info'
                      );
                    }}
                    className="flex items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2 text-xs font-medium text-emerald-600 hover:bg-emerald-500/20"
                  >
                    <Play className="h-3.5 w-3.5" />
                    向下游重跑
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => canvasStore.duplicateNodes([selectedNode])}
                  className="flex items-center justify-center gap-1 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] py-1.5 text-xs text-[var(--gc-text)] hover:border-[var(--primary)]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制节点
                </button>
                <button
                  type="button"
                  onClick={() => canvasStore.deleteNodesByIds([selectedNode.id])}
                  className="flex items-center justify-center gap-1 rounded-xl border border-red-500/30 bg-red-500/10 py-1.5 text-xs text-red-500 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除节点
                </button>
              </div>
            </div>
          </div>
        ) : selectedNodes.length >= 2 ? (
          <div className="space-y-3 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3.5 text-xs">
            <div className="font-semibold text-[var(--gc-text)]">已多选 {selectedNodes.length} 个节点</div>
            <p className="text-[11px] leading-relaxed text-[var(--gc-muted)]">
              可一键编组为分区框整理视觉层级，或批量复制、删除。
            </p>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => canvasStore.groupSelectedNodes('新建分区')}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] py-2 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
              >
                <Frame className="h-3.5 w-3.5" />
                编组为分区
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => canvasStore.duplicateNodes(selectedNodes)}
                  className="flex items-center justify-center gap-1 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] py-1.5 text-xs text-[var(--gc-text)]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制选中
                </button>
                <button
                  type="button"
                  onClick={() => canvasStore.deleteNodesByIds(selectedNodes.map((n) => n.id))}
                  className="flex items-center justify-center gap-1 rounded-xl border border-red-500/30 bg-red-500/10 py-1.5 text-xs text-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除选中
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* 0 nodes selected: 4-Stage Pipeline Checklist */
          <div className="space-y-3">
            <div className="text-xs font-semibold text-[var(--gc-text)]">Gravity 四阶段成片进度</div>
            <div className="space-y-2">
              {[
                {
                  step: '1. 设定与提示词',
                  done: stats.promptCount > 0 || stats.imageCount > 0,
                  detail: stats.promptCount > 0 ? `已有 ${stats.promptCount} 张提示词设定` : '可用 AI 导演或新建提示词卡',
                },
                {
                  step: '2. 分镜出图',
                  done: stats.imageReady > 0,
                  detail: `${stats.imageReady}/${stats.imageCount} 张画面已就绪`,
                },
                {
                  step: '3. 视频生成与配音',
                  done: stats.videoReady > 0,
                  detail: `${stats.videoReady}/${stats.videoCount} 条视频 · ${stats.audioCount} 条音轨`,
                },
                {
                  step: '4. 合并成片与送审',
                  done: stats.finalReady > 0,
                  detail: stats.finalReady > 0 ? '最终成片已落盘，可一键送审' : '点击「成片出口」合并导出 MP4',
                },
              ].map((row) => (
                <div
                  key={row.step}
                  className="flex items-start gap-2.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-2.5"
                >
                  {row.done ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  ) : (
                    <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gc-muted)]" />
                  )}
                  <div>
                    <div className="text-xs font-medium text-[var(--gc-text)]">{row.step}</div>
                    <div className="mt-0.5 text-[10px] text-[var(--gc-muted)]">{row.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => onQuickAdd('ImageGenNode')}
                className="flex items-center justify-center gap-1 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] py-2 text-[11px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
              >
                <ImageIcon className="h-3.5 w-3.5 text-purple-500" />
                新建生图
              </button>
              <button
                type="button"
                onClick={() => onQuickAdd('VideoGenNode')}
                className="flex items-center justify-center gap-1 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] py-2 text-[11px] font-medium text-[var(--gc-text)] hover:border-rose-500"
              >
                <Film className="h-3.5 w-3.5 text-rose-500" />
                新建生视频
              </button>
            </div>
            <p className="text-[10px] leading-relaxed text-[var(--gc-muted)]">
              提示：点击任意画布节点即可在卡片下方展开 LibTV 悬浮创作栏，并在此检视上下游连线与版本。
            </p>
          </div>
        )}
          </div>
        )}
      </div>
    </aside>
  );
}
