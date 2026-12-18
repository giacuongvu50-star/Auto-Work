import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCreationAccess } from '../../../creative-workspace/CreationAccess';
import { confirmDialog } from '@/lib/uiDialog';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  type Connection,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './canvas-theme.css';
import {
  AlertCircle,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  Clapperboard,
  Copy,
  Film,
  FolderDown,
  Frame,
  Info,
  Keyboard,
  Loader2,
  Maximize,
  Play,
  Redo2,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Target,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  collectOrderedVideoClips,
  createNodeId,
  getNodeImageUrl,
  getActiveNodeVersion,
  getNodeVideoUrl,
  isConnectionAllowed,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasRunStage,
} from '@gravity/core';
import ThemeToggle from '@/components/layout/ThemeToggle';
import { CanvasLeftRail } from './CanvasLeftRail';
import { CanvasMediaLightbox } from './CanvasMediaLightbox';
import { CanvasMediaToolsModal } from './CanvasMediaToolsModal';
import { NodeContextMenu } from './NodeContextMenu';
import { CanvasRunConfirmModal } from './CanvasRunConfirmModal';
const ReelExportModal = lazy(() => import('./ReelExportModal'));
const CoverTypographyModal = lazy(() =>
  import('./CoverTypographyModal').then((m) => ({ default: m.CoverTypographyModal }))
);
const CanvasCopyPackModal = lazy(() =>
  import('./CanvasCopyPackModal').then((m) => ({ default: m.CanvasCopyPackModal }))
);
import { CanvasStudioDock, type StudioDirectorMode, type StudioDockTab } from './CanvasStudioDock';
import {
  canvasStore,
  useCanvasSelector,
  type CanvasSaveStatus,
  type FlowCanvasEdge,
  type FlowCanvasNode,
} from './canvasStore';
import { gravityCanvasNodeTypes } from './nodes/CanvasNodes';
import { buildCanvasWorkflowExportJson, filterCanvasNodesForSearch } from './canvasWorkflowIO';

interface WorkspaceProps {
  canvasId: string;
  onBack: () => void;
  onNavigateReview?: () => void;
  onOpenSettings?: () => void;
  boundTask?: { id: string; topic: string; channel?: string } | null;
  onOpenBoundTask?: (taskId: string) => void;
}

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');

export default function CanvasWorkspace(props: WorkspaceProps) {
  return (
    <ReactFlowProvider>
      <CanvasWorkspaceInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasWorkspaceInner({ canvasId, onBack, onNavigateReview, onOpenSettings, boundTask, onOpenBoundTask }: WorkspaceProps) {
  const reactFlow = useReactFlow<FlowCanvasNode, FlowCanvasEdge>();
  const [loading, setLoading] = useState(true);
  const access = useCreationAccess(true);
  const needsText = access?.text === 'mock';
  const needsMedia = access?.minimax === false;
  const [dockOpen, setDockOpen] = useState(true);
  const [dockTab, setDockTab] = useState<StudioDockTab>('director');
  const [directorMode, setDirectorMode] = useState<StudioDirectorMode>('chat');
  const [savingTpl, setSavingTpl] = useState(false);
  const [runConfirmOpen, setRunConfirmOpen] = useState(false);
  const [runConfirmStage, setRunConfirmStage] = useState<CanvasRunStage>('all');
  const [copyPackOpen, setCopyPackOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [nodeSearchOpen, setNodeSearchOpen] = useState(false);
  const [nodeSearchQuery, setNodeSearchQuery] = useState('');
  const [nodeSearchIdx, setNodeSearchIdx] = useState(0);
  const nodeSearchInputRef = useRef<HTMLInputElement>(null);
  const [dragOverCanvas, setDragOverCanvas] = useState(false);
  const [failedFocusIdx, setFailedFocusIdx] = useState(0);
  const [runElapsedSec, setRunElapsedSec] = useState(0);
  const dragDepthRef = useRef(0);
  const [menu, setMenu] = useState<{ node: FlowCanvasNode; x: number; y: number } | null>(null);

  const name = useCanvasSelector((s) => s.name);
  const nodes = useCanvasSelector((s) => s.nodes);
  const edges = useCanvasSelector((s) => s.edges);
  const viewport = useCanvasSelector((s) => s.viewport);
  const runState = useCanvasSelector((s) => s.runState);
  const saveStatus = useCanvasSelector((s) => s.saveStatus);
  const canUndo = useCanvasSelector((s) => s.past.length > 0);
  const canRedo = useCanvasSelector((s) => s.future.length > 0);
  const toast = useCanvasSelector((s) => s.toast);
  const reelModalOpen = useCanvasSelector((s) => s.reelModalOpen);
  const coverModalOpen = useCanvasSelector((s) => Boolean(s.coverModalNodeId));


  useEffect(() => {
    let closed = false;
    setLoading(true);
    window.gravity.canvas
      .get(canvasId)
      .then((detail) => {
        if (!closed) canvasStore.hydrate(detail);
      })
      .catch((err) => {
        canvasStore.showToast(err instanceof Error ? err.message : '加载画布失败', 'error');
      })
      .finally(() => {
        if (!closed) setLoading(false);
      });

    const unsub = window.gravity.canvas.onEvent((evt) => {
      if (evt.canvasId !== canvasId) return;
      if (evt.type === 'run-state') {
        canvasStore.setRunState(evt.runState);
        if (evt.runState.status === 'completed' && evt.runState.totalCount > 0) {
          canvasStore.showToast(evt.runState.label || 'Gravity 自动执行完成', 'success');
        }
      } else if (evt.type === 'node-updated') {
        canvasStore.applyServerNodeData(evt.nodeId, evt.data);
      } else if (evt.type === 'reel-exported') {
        canvasStore.showToast(`最终成片已合并完成（${evt.durationSeconds}s）`, 'success');
      }
    });

    return () => {
      closed = true;
      unsub();
      void canvasStore.flushSave();
      canvasStore.reset();
    };
  }, [canvasId]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (canvasStore.hasPendingSave()) {
        void canvasStore.flushSave();
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'f') {
        e.preventDefault();
        setNodeSearchOpen(true);
        setNodeSearchIdx(0);
        requestAnimationFrame(() => nodeSearchInputRef.current?.focus());
        return;
      }
      if (e.key === 'Escape') {
        if (nodeSearchOpen) {
          setNodeSearchOpen(false);
          return;
        }
        setMenu(null);
        setShortcutsOpen(false);
        if (canvasStore.getState().lightbox) {
          canvasStore.closeLightbox();
          return;
        }
        canvasStore.clearSelection();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (!mod) return;
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        canvasStore.undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        canvasStore.redo();
      } else if (key === 'd') {
        e.preventDefault();
        const selected = canvasStore.getState().nodes.filter((n) => n.selected && n.type !== 'GroupFrame');
        if (selected.length > 0) {
          const count = canvasStore.duplicateNodes(selected);
          if (count > 0) canvasStore.showToast(`已克隆 ${count} 个节点`, 'info');
        }
      } else if (key === 'c') {
        const textSelection = window.getSelection()?.toString();
        if (textSelection && textSelection.length > 0) return;
        const count = canvasStore.copySelectedNodes();
        if (count > 0) {
          e.preventDefault();
          canvasStore.showToast(`已复制 ${count} 个节点（Cmd/Ctrl+V 粘贴）`, 'info');
        }
      } else if (key === 'v') {
        if (!canvasStore.getState().clipboard) return;
        const count = canvasStore.pasteClipboard();
        if (count > 0) {
          e.preventDefault();
          canvasStore.showToast(`已粘贴 ${count} 个节点`, 'success');
        }
      } else if (key === 'a') {
        const count = canvasStore.selectAllNodes();
        if (count > 0) {
          e.preventDefault();
          canvasStore.showToast(`已全选 ${count} 个节点`, 'info');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nodeSearchOpen]);

  const focusNodeById = useCallback(
    (nodeId: string) => {
      canvasStore.selectOnlyNode(nodeId);
      requestAnimationFrame(() => {
        void reactFlow.fitView({
          nodes: [{ id: nodeId }],
          padding: { top: '72px', bottom: '320px', left: '140px', right: '140px' },
          maxZoom: 0.95,
          duration: 240,
        });
      });
    },
    [reactFlow]
  );

  const centerPos = useCallback(() => {
    const leftOffset = 68;
    const rightOffset = dockOpen ? 332 : 0;
    const cx = leftOffset + Math.max(240, window.innerWidth - leftOffset - rightOffset) / 2 - 150;
    const cy = Math.max(120, window.innerHeight / 2 - 160);
    return reactFlow.screenToFlowPosition({ x: cx, y: cy });
  }, [reactFlow, dockOpen]);

  const addSimpleNode = useCallback(
    (type: string, nameLabel: string, extraData: Record<string, unknown> = {}, extraStyle?: Record<string, unknown>) => {
      const existing = canvasStore.getState().nodes;
      const base = centerPos();
      const jitter = (existing.length % 5) * 28;
      const node: FlowCanvasNode = {
        id: createNodeId(type.toLowerCase()),
        type,
        position: { x: base.x + jitter, y: base.y + jitter },
        ...(extraStyle ? { style: extraStyle, zIndex: -1 } : {}),
        data: {
          snapshot: { name: nameLabel },
          ...extraData,
        },
      };
      canvasStore.addNode(node);
      if (type !== 'GroupFrame') {
        focusNodeById(node.id);
      }
    },
    [centerPos, focusNodeById]
  );

  const handleImportLocalMedia = useCallback(async () => {
    try {
      const items = await window.gravity.canvas.pickLocalMedia(canvasId);
      if (items.length === 0) return;
      const base = centerPos();
      const newNodes: FlowCanvasNode[] = items.map((item, idx) => ({
        id: createNodeId(item.mediaKind),
        type: item.mediaKind === 'video' ? 'VideoCard' : item.mediaKind === 'audio' ? 'AudioCard' : 'ImageCard',
        position: { x: base.x + idx * 260, y: base.y },
        data: {
          snapshot: {
            name: item.name,
            media_url: item.filePath,
            thumbnail_url: item.mediaKind === 'image' ? item.filePath : null,
          },
        },
      }));
      canvasStore.addNodesAndEdges(newNodes, []);
      if (newNodes.length === 1) {
        focusNodeById(newNodes[0].id);
      }
      canvasStore.showToast(`已导入 ${items.length} 个本地素材`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导入素材失败', 'error');
    }
  }, [canvasId, centerPos, focusNodeById]);

  const handleDropFilesOnCanvas = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setDragOverCanvas(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      const paths = files
        .map((file) => window.gravity?.canvas?.getPathForFile?.(file) || '')
        .filter((p) => p.length > 0);
      if (paths.length === 0) {
        canvasStore.showToast('未读取到本地文件路径，请点击左侧「素材广场」导入', 'info');
        return;
      }
      try {
        const items = await window.gravity.canvas.importLocalPaths(canvasId, paths);
        if (items.length === 0) {
          canvasStore.showToast('仅支持拖入图片（PNG/JPG/WebP）、视频（MP4/MOV/WebM）或音频（MP3/WAV）', 'info');
          return;
        }
        const dropPos = reactFlow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const newNodes: FlowCanvasNode[] = items.map((item, idx) => ({
          id: createNodeId(item.mediaKind),
          type: item.mediaKind === 'video' ? 'VideoCard' : item.mediaKind === 'audio' ? 'AudioCard' : 'ImageCard',
          position: { x: dropPos.x + idx * 270, y: dropPos.y },
          data: {
            snapshot: {
              name: item.name,
              media_url: item.filePath,
              thumbnail_url: item.mediaKind === 'image' ? item.filePath : null,
            },
          },
        }));
        canvasStore.addNodesAndEdges(newNodes, []);
        if (newNodes.length === 1) {
          focusNodeById(newNodes[0].id);
        }
        canvasStore.showToast(`已拖入 ${items.length} 个本地素材到画布`, 'success');
      } catch (err) {
        canvasStore.showToast(err instanceof Error ? err.message : '拖入素材失败', 'error');
      }
    },
    [canvasId, focusNodeById, reactFlow]
  );

  const handleRunAll = useCallback((stage: CanvasRunStage = 'all') => {
    setRunConfirmStage(stage);
    setRunConfirmOpen(true);
  }, []);

  const executeConfirmedRun = useCallback(
    async (opts: { forceRerun: boolean; onlyNodeIds?: string[] }) => {
      await canvasStore.flushSave();
      void window.gravity.canvas.runAll(canvasId, opts);
    },
    [canvasId]
  );

  const handleAutoLayout = useCallback(() => {
    canvasStore.autoLayout();
    requestAnimationFrame(() => void reactFlow.fitView({ padding: 0.2, duration: 350 }));
  }, [reactFlow]);

  const handleSaveTemplate = useCallback(async () => {
    if (savingTpl) return;
    setSavingTpl(true);
    try {
      await canvasStore.flushSave();
      const tpl = await window.gravity.canvas.saveAsTemplate(canvasId);
      canvasStore.showToast(`已保存模板「${tpl.name}」`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '保存模板失败', 'error');
    } finally {
      setSavingTpl(false);
    }
  }, [canvasId, savingTpl]);

  const handleExportWorkflowJson = useCallback(async () => {
    try {
      await canvasStore.flushSave();
      const st = canvasStore.getState();
      const json = buildCanvasWorkflowExportJson({
        name: st.name,
        nodes: st.nodes as unknown as CanvasNodeRecord[],
        edges: st.edges as unknown as CanvasEdgeRecord[],
        viewport: st.viewport,
      });
      const res = await window.gravity.canvas.saveTextFile(
        json,
        `${st.name || 'gravity-workflow'}.json`,
        'json'
      );
      if (!res.canceled) {
        canvasStore.showToast('已导出画布工作流 JSON，可在其他设备或画布中心一键导入', 'success');
      }
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导出工作流失败', 'error');
    }
  }, []);

  const nodeSearchResults = useMemo(
    () =>
      nodeSearchOpen
        ? filterCanvasNodesForSearch(nodes as unknown as CanvasNodeRecord[], nodeSearchQuery)
        : [],
    [nodeSearchOpen, nodes, nodeSearchQuery]
  );

  const handleJumpSearchedNode = useCallback(
    (nodeId: string) => {
      focusNodeById(nodeId);
      setNodeSearchOpen(false);
    },
    [focusNodeById]
  );

  const handleDeliverReview = useCallback(async () => {
    const state = canvasStore.getState();
    const finalNode = state.nodes.find((n) => n.type === 'FinalCutNode');
    const finalPath = finalNode?.data?.snapshot?.media_url;
    const hasVideoNodes = state.nodes.some((n) => n.type === 'VideoGenNode' || n.type === 'VideoCard' || n.type === 'FinalCutNode');
    const hasReadyImages = state.nodes.some(
      (n) =>
        (n.type === 'ImageGenNode' || n.type === 'SequenceGridNode' || n.type === 'ImageCard' || (n.type === 'AssetCard' && !n.data?.websiteReference)) &&
        Boolean(n.data?.snapshot?.media_url || n.data?.versions?.some((v) => Boolean(v.url)))
    );
    if (!finalPath && !hasReadyImages) {
      if (hasVideoNodes) {
        canvasStore.setReelModalOpen(true);
        canvasStore.showToast('请先在成片轻剪辑中合成最终成片，再送入审核中心', 'info');
      } else {
        canvasStore.showToast('请先在画布中生成或导入至少一张图片，再送入审核中心', 'info');
      }
      return;
    }
    try {
      await canvasStore.flushSave();
      await window.gravity.canvas.deliverToReview(canvasId, {});
      canvasStore.showToast(finalPath ? '已将视频成片送入 Gravity 内容审核中心' : '已将图文套图送入 Gravity 内容审核中心', 'success');
      onNavigateReview?.();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '送审失败', 'error');
    }
  }, [canvasId, onNavigateReview]);

  const handleExportPhotoBundle = useCallback(async () => {
    if (!window.gravity?.content?.exportBundle) return;
    const state = canvasStore.getState();
    const refSourceIds = new Set(
      state.edges
        .filter((e) => e.targetHandle === 'ref_images' || e.data?.role === 'reference')
        .map((e) => e.source)
    );
    const active=(node:typeof state.nodes[number])=>getActiveNodeVersion(node as unknown as CanvasNodeRecord);
    const plan=state.nodes.map(n=>active(n)?.notePlan).find(Boolean);
    const candidates = state.nodes
      .filter(n=>!plan||!!active(n)?.notePlan)
      .filter(
        (n) =>
          n.type === 'ImageGenNode' ||
          n.type === 'SequenceGridNode' ||
          n.type === 'ImageCard' ||
          (n.type === 'AssetCard' && !n.data?.websiteReference)
      )
      .map((n) => ({
        node: n,
        url: getNodeImageUrl(n as unknown as CanvasNodeRecord) || n.data?.snapshot?.media_url || '',
      }))
      .filter((item) => Boolean(item.url));
    if (candidates.length === 0) {
      canvasStore.showToast('画布里还没有已生成的图片，先执行生成或导入本地图再导出', 'info');
      return;
    }
    candidates.sort((a, b) => {
      const aRef = refSourceIds.has(a.node.id) && !state.edges.some((e) => e.target === a.node.id);
      const bRef = refSourceIds.has(b.node.id) && !state.edges.some((e) => e.target === b.node.id);
      if (aRef !== bRef) return aRef ? 1 : -1;
      const dy = (a.node.position?.y ?? 0) - (b.node.position?.y ?? 0);
      if (Math.abs(dy) > 120) return dy;
      return (a.node.position?.x ?? 0) - (b.node.position?.x ?? 0);
    });
    if(plan&&(candidates.length!==plan.pages.length||candidates.some(({node},idx)=>{
      const version=active(node);
      return version?.notePage!==idx||JSON.stringify(version.notePlan)!==JSON.stringify(plan)||node.data.task?.status==='failed';
    }))){
      canvasStore.showToast('套图缺页或版本不一致，请先完成全部页面','error');
      return;
    }
    const textSnippets = state.nodes
      .filter((n) => n.type === 'TextNote' && (n.data?.params?.prompt || '').trim())
      .map((n) => (n.data?.params?.prompt || '').trim());
    const slideNotes = candidates.map(
      ({ node }, idx) =>
        `${idx + 1}. ${node.data?.snapshot?.name || `配图 ${idx + 1}`}${
          (node.data?.params?.prompt || '').trim() ? `：${(node.data?.params?.prompt || '').trim()}` : ''
        }`
    );
    const copyText = plan?[plan.title,plan.body,plan.hashtags.map(t=>'#'+t).join(' ')].join('\n\n'):[
      state.name || '创作画布套图',
      '',
      ...(textSnippets.length > 0 ? textSnippets : ['【套图画面说明】', ...slideNotes]),
    ].join('\n');

    try {
      const res = await window.gravity.content.exportBundle({
        title: plan?.title || state.name || '创作画布套图',
        copyText,
        mediaItems: candidates.map(({ node, url }, idx) => ({
          path: url,
          label: idx === 0 ? '封面' : node.data?.snapshot?.name || `配图${idx + 1}`,
        })),
      });
      if (!res.canceled) {
        canvasStore.showToast(
          `已导出 ${res.exportedMediaCount ?? 0} 张套图${res.hasCopyFile ? ' + 发布文案.txt' : ''}，并已打开文件夹`,
          'success'
        );
      }
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '打包导出套图失败', 'error');
    }
  }, []);

  const playableClips = useMemo(
    () => collectOrderedVideoClips(nodes as unknown as CanvasNodeRecord[]),
    [nodes]
  );
  const hasVideoStructure = useMemo(
    () => nodes.some((n) => n.type === 'VideoGenNode' || n.type === 'VideoCard' || n.type === 'FinalCutNode'),
    [nodes]
  );
  const readyImageCount = useMemo(
    () =>
      nodes.filter(
        (n) =>
          (n.type === 'ImageGenNode' || n.type === 'SequenceGridNode' || n.type === 'ImageCard' || (n.type === 'AssetCard' && !n.data?.websiteReference)) &&
          Boolean(n.data?.snapshot?.media_url || n.data?.versions?.some((v) => Boolean(v.url)))
      ).length,
    [nodes]
  );
  const styledEdges = useMemo(() => {
    const runningIds = new Set(
      nodes.filter((n) => n.data?.task?.status === 'running').map((n) => n.id)
    );
    const activeIds = new Set<string>(
      nodes.filter((n) => n.selected && n.type !== 'GroupFrame').map((n) => n.id)
    );
    if (hoveredNodeId) activeIds.add(hoveredNodeId);
    const hasFocus = activeIds.size > 0;

    return edges.map((edge) => {
      const touchesRunning = runningIds.has(edge.source) || runningIds.has(edge.target);
      const touchesFocus = activeIds.has(edge.source) || activeIds.has(edge.target);
      const cls = touchesRunning
        ? 'gravity-edge-running'
        : hasFocus
          ? touchesFocus
            ? 'gravity-edge-highlight'
            : 'gravity-edge-dim'
          : undefined;
      return {
        ...edge,
        animated: Boolean(edge.animated || touchesRunning),
        className: [edge.className, cls].filter(Boolean).join(' ') || undefined,
      };
    });
  }, [edges, nodes, hoveredNodeId]);
  const selectedContent = useMemo(
    () => nodes.filter((n) => n.selected && n.type !== 'GroupFrame'),
    [nodes]
  );
  const selectedRunnableCount = useMemo(
    () =>
      selectedContent.filter(
        (n) =>
          n.type === 'ImageGenNode' ||
          n.type === 'VideoGenNode' ||
          n.type === 'SequenceGridNode' ||
          n.type === 'AudioCard' ||
          n.type === 'FinalCutNode'
      ).length,
    [selectedContent]
  );
  const failedNodes = useMemo(
    () => nodes.filter((n) => n.data?.task?.status === 'failed'),
    [nodes]
  );

  const handleFocusNextFailed = useCallback(() => {
    if (failedNodes.length === 0) return;
    const target = failedNodes[failedFocusIdx % failedNodes.length];
    setFailedFocusIdx((i) => i + 1);
    focusNodeById(target.id);
  }, [failedNodes, failedFocusIdx, focusNodeById]);

  const handleRetryFailedNodes = useCallback(() => {
    if (failedNodes.length === 0) return;
    void executeConfirmedRun({
      forceRerun: true,
      onlyNodeIds: failedNodes.map((n) => n.id),
    });
  }, [failedNodes, executeConfirmedRun]);

  useEffect(() => {
    if (runState.status !== 'running') {
      setRunElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setRunElapsedSec(0);
    const timer = window.setInterval(() => {
      setRunElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [runState.status]);

  const activeRunningNode = useMemo(
    () => nodes.find((n) => n.data?.task?.status === 'running') ?? null,
    [nodes]
  );

  const handleBackClick = useCallback(async () => {
    if (runState.status === 'running') {
      const done = runState.completedCount + runState.failedCount;
      const ok = await confirmDialog(
        `当前画布仍在执行生成任务（已完成 ${done}/${runState.totalCount}）。\n返回列表后任务仍会在后台继续运行，随时点回此画布即可查看最新进度。`,
        {
          title: '画布正在后台执行',
          confirmLabel: '返回列表（后台继续）',
          cancelLabel: '留在画布查看',
          tone: 'default',
        }
      );
      if (!ok) return;
    }
    await canvasStore.flushSave();
    onBack();
  }, [runState.status, runState.completedCount, runState.failedCount, runState.totalCount, onBack]);

  const handleValidConnection = useCallback((conn: Connection | FlowCanvasEdge) => {
    const st = canvasStore.getState();
    const src = st.nodes.find((n) => n.id === conn.source) as unknown as CanvasNodeRecord | undefined;
    const tgt = st.nodes.find((n) => n.id === conn.target) as unknown as CanvasNodeRecord | undefined;
    return isConnectionAllowed(
      src,
      tgt,
      st.edges as unknown as CanvasEdgeRecord[],
      conn.targetHandle,
      conn.sourceHandle
    );
  }, []);

  if (loading) {
    return (
      <div className="gravity-canvas-root flex h-full min-h-0 flex-1 items-center justify-center text-sm text-[var(--gc-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--primary)]" />
        加载画布中…
      </div>
    );
  }

  return (
    <div className="gravity-canvas-root relative flex h-full min-h-0 w-full flex-1 overflow-hidden">
      {/* Full-Bleed Infinite Canvas + Floating Chrome Overlay */}
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {/* Floating Dual-Island Top Chrome */}
        <header className="gravity-canvas-caption pointer-events-none absolute inset-x-3.5 top-3 z-[130] flex items-center justify-between gap-2">
          {/* Left Island: Back + Editable Title + Bound Task */}
          <div className="gravity-canvas-island pointer-events-auto flex h-11 min-w-0 max-w-[46%] items-center gap-1.5 rounded-2xl px-2">
            <button
              type="button"
              onClick={() => void handleBackClick()}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--gc-muted)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
              aria-label="返回画布列表"
              title="返回画布列表"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <input
              value={name}
              onChange={(e) => canvasStore.setName(e.target.value)}
              className="gravity-canvas-title-input min-w-[110px] max-w-[200px] flex-1 truncate text-sm font-semibold xl:max-w-[250px]"
              placeholder="未命名画布"
            />
            {boundTask ? (
              <button
                type="button"
                onClick={() => onOpenBoundTask?.(boundTask.id)}
                title={`返回关联任务「${boundTask.topic}」`}
                className="hidden max-w-[180px] shrink-0 items-center gap-1.5 truncate rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-200 xl:inline-flex"
              >
                <span className="truncate">关联任务：{boundTask.topic}</span>
              </button>
            ) : (
              <span className="hidden shrink-0 whitespace-nowrap rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-foreground)] 2xl:inline-block">
                {hasVideoStructure ? '视频工作流' : '图文套图流'}
              </span>
            )}
            {(needsText || needsMedia) && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                title="打开模型设置，配置文本或媒体服务"
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              >
                模型设置
              </button>
            )}
          </div>

          {/* Right Island: Run + Export/Review + Utilities + AI Director */}
          <div className="gravity-canvas-island pointer-events-auto flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl px-2">
            {runState.status === 'running' ? (
              <button
                type="button"
                onClick={() => void window.gravity.canvas.stopRun(canvasId)}
                className="flex h-8 items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-600 px-3 text-xs font-medium text-white shadow-sm hover:bg-red-500"
              >
                <Square className="h-3 w-3 fill-current" />
                停止执行
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunAll()}
                className="flex h-8 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-emerald-500"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                全自动执行
              </button>
            )}

            {hasVideoStructure ? (
              <button
                type="button"
                onClick={() => canvasStore.setReelModalOpen(true)}
                className="flex h-8 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 text-xs font-medium text-[var(--gc-text)] transition-colors hover:border-emerald-500/50 hover:bg-emerald-500/10"
              >
                <Clapperboard className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                成片出口
                {playableClips.length > 0 && (
                  <span className="rounded-full bg-emerald-500/15 px-1.5 text-[10px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-300">
                    {playableClips.length}
                  </span>
                )}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleDeliverReview()}
                  className="flex h-8 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 text-xs font-medium text-[var(--gc-text)] transition-colors hover:border-purple-500/50 hover:bg-purple-500/10"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-purple-600 dark:text-purple-300" />
                  送入审核
                  {readyImageCount > 0 && (
                    <span className="rounded-full bg-purple-500/15 px-1.5 text-[10px] font-semibold tabular-nums text-purple-600 dark:text-purple-300">
                      {readyImageCount}
                    </span>
                  )}
                </button>
                {readyImageCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const state = canvasStore.getState();
                        const selectedImg = state.nodes.find(
                          (n) =>
                            n.selected &&
                            (n.type === 'ImageGenNode' || n.type === 'ImageCard' || n.type === 'SequenceGridNode') &&
                            Boolean(getNodeImageUrl(n as unknown as CanvasNodeRecord) || n.data?.snapshot?.media_url)
                        );
                        const firstImg =
                          selectedImg ??
                          state.nodes.find(
                            (n) =>
                              (n.type === 'ImageGenNode' || n.type === 'ImageCard' || n.type === 'SequenceGridNode') &&
                              Boolean(getNodeImageUrl(n as unknown as CanvasNodeRecord) || n.data?.snapshot?.media_url)
                          );
                        if (firstImg) canvasStore.openCoverModal(firstImg.id);
                      }}
                      title="为 3:4 封面图加醒目大字标题与角标贴纸（1:1 实时预览）"
                      className="flex h-8 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 text-xs font-medium text-[var(--gc-text)] transition-colors hover:border-amber-500/50 hover:bg-amber-500/10"
                    >
                      <Type className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                      封面加字
                    </button>
                    <button
                      type="button"
                      onClick={() => setCopyPackOpen(true)}
                      title="AI 一键配完整文案 + 小红书/抖音/知乎一鱼多吃跨平台改写"
                      className="flex h-8 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 text-xs font-medium text-[var(--gc-text)] transition-colors hover:border-purple-500/50 hover:bg-purple-500/10"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-purple-600 dark:text-purple-300" />
                      {nodes.some(n=>n.data.versions?.some(v=>v.notePlan))?"笔记文案":"AI 配文"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportPhotoBundle()}
                      title="一键打包导出全部套图与发布文案.txt 到本地文件夹"
                      className="flex h-8 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 text-xs font-medium text-[var(--gc-text)] transition-colors hover:border-emerald-500/50 hover:bg-emerald-500/10"
                    >
                      <FolderDown className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      导出套图
                    </button>
                  </>
                )}
              </>
            )}

            <div className="flex items-center gap-0.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)]/85 p-0.5">
              <button
                type="button"
                disabled={!canUndo}
                onClick={() => canvasStore.undo()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--gc-text-secondary)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)] disabled:opacity-35"
                title="撤销 (Cmd/Ctrl+Z)"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={() => canvasStore.redo()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--gc-text-secondary)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)] disabled:opacity-35"
                title="重做 (Cmd/Ctrl+Shift+Z)"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void reactFlow.fitView({ padding: 0.2, duration: 300 })}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--gc-text-secondary)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                title="适应视图"
                aria-label="适应视图"
              >
                <Maximize className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setNodeSearchOpen((v) => !v);
                  setNodeSearchIdx(0);
                  requestAnimationFrame(() => nodeSearchInputRef.current?.focus());
                }}
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                  nodeSearchOpen
                    ? 'bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                    : 'text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]'
                }`}
                title={`查找节点 (${IS_MAC ? '⌘F' : 'Ctrl+F'})`}
                aria-label="查找画布节点"
                aria-expanded={nodeSearchOpen}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen((v) => !v)}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                    shortcutsOpen
                      ? 'bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                      : 'text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]'
                  }`}
                  title="画布快捷键速查"
                  aria-label="画布快捷键速查"
                  aria-expanded={shortcutsOpen}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                </button>
                {shortcutsOpen && (
                  <div className="gravity-canvas-panel absolute right-0 top-9 z-[140] w-64 rounded-2xl p-3 text-xs shadow-xl">
                    <div className="mb-2 flex items-center justify-between font-semibold text-[var(--gc-text)]">
                      <span>画布快捷键</span>
                      <span className="text-[10px] font-normal text-[var(--gc-muted)]">Shift + 拖拽框选</span>
                    </div>
                    <div className="space-y-1.5 text-[11px] text-[var(--gc-text-secondary)]">
                      {[
                        ['查找定位节点', IS_MAC ? '⌘F' : 'Ctrl+F'],
                        ['撤销 / 重做', IS_MAC ? '⌘Z / ⌘⇧Z' : 'Ctrl+Z / Ctrl+Shift+Z'],
                        ['复制 / 粘贴子图', IS_MAC ? '⌘C / ⌘V' : 'Ctrl+C / Ctrl+V'],
                        ['原地克隆选中', IS_MAC ? '⌘D' : 'Ctrl+D'],
                        ['全选所有节点', IS_MAC ? '⌘A' : 'Ctrl+A'],
                        ['删除选中', 'Backspace / Del'],
                        ['取消选择', 'Esc'],
                      ].map(([label, keys]) => (
                        <div key={label} className="flex items-center justify-between gap-2">
                          <span>{label}</span>
                          <kbd className="rounded-md border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--gc-text)]">
                            {keys}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mx-0.5">
              <SaveBadge status={saveStatus} />
            </div>

            <button
              type="button"
              onClick={() => {
                if (!dockOpen) {
                  setDockOpen(true);
                  setDockTab('director');
                } else {
                  setDockOpen(false);
                }
              }}
              className={`flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                dockOpen
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--accent-foreground)] hover:border-[var(--primary)]'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              AI 导演
            </button>

            <div className="ml-0.5 scale-90">
              <ThemeToggle />
            </div>
          </div>
        </header>

        <CanvasLeftRail
          onFocusNode={focusNodeById}
          onAddNode={addSimpleNode}
          onImportLocalMedia={() => void handleImportLocalMedia()}
          onAutoLayout={handleAutoLayout}
          onOpenDirector={() => {
            setDockOpen(true);
            setDockTab('director');
            setDirectorMode('blueprint');
          }}
          onOpenReelEditor={() => canvasStore.setReelModalOpen(true)}
          onRunAll={() => void handleRunAll()}
          onSaveTemplate={() => void handleSaveTemplate()}
          onExportWorkflowJson={() => void handleExportWorkflowJson()}
          onDeliverReview={() => void handleDeliverReview()}
          savingTemplate={savingTpl}
        />

        <div
          className="gravity-canvas-flow relative min-h-0 min-w-0 flex-1"
          onDragEnter={(e) => {
            if (!e.dataTransfer?.types?.includes('Files')) return;
            e.preventDefault();
            dragDepthRef.current += 1;
            setDragOverCanvas(true);
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types?.includes('Files')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={(e) => {
            if (!e.dataTransfer?.types?.includes('Files')) return;
            e.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setDragOverCanvas(false);
          }}
          onDrop={(e) => void handleDropFilesOnCanvas(e)}
        >
          {nodeSearchOpen && (
            <div
              role="dialog"
              aria-label="查找画布节点"
              className="pointer-events-auto absolute left-1/2 top-[68px] z-[135] w-[min(420px,calc(100%-24px))] -translate-x-1/2"
            >
              <div className="gravity-canvas-panel overflow-hidden rounded-2xl border border-[var(--primary-border)] shadow-xl">
                <div className="flex items-center gap-2 border-b border-[var(--gc-border)] px-3 py-2">
                  <Search className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
                  <input
                    ref={nodeSearchInputRef}
                    type="text"
                    aria-label="输入节点名称、类型或提示词搜索"
                    value={nodeSearchQuery}
                    onChange={(e) => {
                      setNodeSearchQuery(e.target.value);
                      setNodeSearchIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setNodeSearchOpen(false);
                      } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setNodeSearchIdx((i) =>
                          nodeSearchResults.length > 0 ? (i + 1) % nodeSearchResults.length : 0
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setNodeSearchIdx((i) =>
                          nodeSearchResults.length > 0
                            ? (i - 1 + nodeSearchResults.length) % nodeSearchResults.length
                            : 0
                        );
                      } else if (e.key === 'Enter' && nodeSearchResults.length > 0) {
                        e.preventDefault();
                        const hit = nodeSearchResults[Math.min(nodeSearchIdx, nodeSearchResults.length - 1)];
                        if (hit) handleJumpSearchedNode(hit.id);
                      }
                    }}
                    placeholder="按节点名、类型（生图/视频）、提示词或状态（失败）查找…"
                    className="min-w-0 flex-1 bg-transparent text-xs text-[var(--gc-text)] placeholder:text-[var(--gc-muted)] focus:outline-none"
                  />
                  <span className="shrink-0 text-[10px] text-[var(--gc-muted)]">
                    {nodeSearchResults.length} 项
                  </span>
                  <button
                    type="button"
                    aria-label="关闭节点搜索"
                    onClick={() => setNodeSearchOpen(false)}
                    className="rounded p-0.5 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto p-1.5">
                  {nodeSearchResults.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-[var(--gc-muted)]">
                      未找到匹配的节点
                    </div>
                  ) : (
                    nodeSearchResults.slice(0, 12).map((item, idx) => {
                      const active = idx === Math.min(nodeSearchIdx, nodeSearchResults.length - 1);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setNodeSearchIdx(idx)}
                          onClick={() => handleJumpSearchedNode(item.id)}
                          className={`flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                            active
                              ? 'bg-[var(--primary-soft)] text-[var(--gc-text)]'
                              : 'text-[var(--gc-text)] hover:bg-[var(--gc-hover)]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  item.status === 'failed'
                                    ? 'bg-red-500'
                                    : item.status === 'running'
                                      ? 'bg-emerald-500'
                                      : item.status === 'completed'
                                        ? 'bg-emerald-400'
                                        : 'bg-slate-400'
                                }`}
                              />
                              <span className="truncate font-medium">{item.name}</span>
                            </div>
                            {item.snippet && (
                              <p className="mt-0.5 truncate text-[11px] text-[var(--gc-muted)]">
                                {item.snippet}
                              </p>
                            )}
                          </div>
                          <span className="shrink-0 rounded-md bg-[var(--gc-card-soft)] px-1.5 py-0.5 text-[10px] text-[var(--gc-muted)]">
                            {item.typeLabel}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {dragOverCanvas && (
            <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--primary)] bg-[var(--gc-overlay-bg)] backdrop-blur-md">
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--primary-border)] bg-[var(--gc-card-bg)] px-6 py-4 shadow-lg">
                <Upload className="h-6 w-6 text-[var(--primary)]" />
                <div className="text-sm font-semibold text-[var(--gc-text)]">松手导入到本地画布</div>
                <div className="text-xs text-[var(--gc-muted)]">支持 PNG / JPG / WebP · MP4 / MOV / WebM · MP3 / WAV</div>
              </div>
            </div>
          )}
          {/* Empty Canvas Guide */}
          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
              <div className="gravity-canvas-panel pointer-events-auto max-w-md rounded-2xl p-6 text-center">
                <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)]">
                  <Bot className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-[var(--gc-text)]">先添加一张图片，试做第一个镜头</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--gc-muted)]">
                  点击「添加图片节点」，选中节点后填入画面描述。也可以在右侧「AI 导演」输入主题，让它规划分镜。
                </p>
                {(needsText || needsMedia) && <p className="mt-2 text-xs text-[var(--gc-muted)]">
                  {needsText && 'AI 导演需要文本模型。'}{needsMedia && '画布生图需要 MiniMax。'}可先添加节点并保存画布。
                </p>}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDockOpen(true);
                      setDockTab('director');
                    }}
                    className="flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] shadow-sm transition-opacity hover:opacity-90"
                  >
                    <Bot className="h-3.5 w-3.5" />
                    AI 导演自动编排
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      addSimpleNode('ImageGenNode', '生图节点', {
                        params: { prompt: '', model: 'image-01', aspect_ratio: '9:16' },
                        versions: [],
                      })
                    }
                    className="flex items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-3 py-2 text-xs font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-purple-500" />
                    添加图片节点
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      addSimpleNode('VideoGenNode', '生视频节点', {
                        params: { prompt: '', model: 'default', duration_seconds: 6, aspect_ratio: '9:16' },
                        versions: [],
                      })
                    }
                    className="flex items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-3 py-2 text-xs font-medium text-[var(--gc-text)] hover:border-rose-500"
                  >
                    <Film className="h-3.5 w-3.5 text-rose-500" />
                    添加视频节点
                  </button>
                </div>
              </div>
            </div>
          )}

          {runState.status === 'running' && (
            <div className="pointer-events-auto absolute left-1/2 top-[68px] z-20 -translate-x-1/2">
              <div className="gravity-canvas-panel flex items-center gap-3 rounded-2xl border-emerald-500/40 px-4 py-2 text-xs shadow-lg">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-500" />
                <div className="min-w-[230px]">
                  <div className="flex items-center justify-between gap-3 font-medium text-[var(--gc-text)]">
                    <span className="max-w-[220px] truncate">
                      {activeRunningNode?.data?.snapshot?.name
                        ? `正在生成：${activeRunningNode.data.snapshot.name}`
                        : runState.label || 'Gravity 自动执行中…'}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                      {runState.completedCount + runState.failedCount}/{runState.totalCount} ·{' '}
                      {String(Math.floor(runElapsedSec / 60)).padStart(2, '0')}:
                      {String(runElapsedSec % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--gc-border)]">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                      style={{
                        width: `${Math.max(
                          8,
                          Math.round(
                            ((runState.completedCount + runState.failedCount) /
                              Math.max(1, runState.totalCount)) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
                {activeRunningNode && (
                  <button
                    type="button"
                    onClick={() => focusNodeById(activeRunningNode.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--gc-border)] px-2 py-1 text-[10px] text-[var(--gc-text-secondary)] hover:border-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-300"
                  >
                    <Target className="h-3 w-3" />
                    定位当前
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void window.gravity.canvas.stopRun(canvasId)}
                  className="shrink-0 rounded-md border border-[var(--gc-border)] px-2 py-1 text-[10px] text-[var(--gc-text-secondary)] hover:border-red-400 hover:bg-red-500/10 hover:text-red-500"
                >
                  停止
                </button>
              </div>
            </div>
          )}

          {runState.status !== 'running' && failedNodes.length > 0 && (
            <div className="pointer-events-auto absolute left-1/2 top-[68px] z-20 -translate-x-1/2">
              <div className="gravity-canvas-panel flex flex-wrap items-center gap-2.5 rounded-2xl border-red-500/40 px-4 py-2 text-xs">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                <div className="max-w-[280px] truncate">
                  <span className="font-semibold text-red-600 dark:text-red-300">
                    {failedNodes.length} 个节点执行失败
                  </span>
                  {failedNodes[0]?.data?.task?.error && (
                    <span className="ml-1.5 text-[11px] text-[var(--gc-muted)]">
                      · {failedNodes[0].data.task.error}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleFocusNextFailed}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-red-400"
                >
                  <Target className="h-3 w-3 text-red-500" />
                  定位失败节点
                </button>
                <button
                  type="button"
                  onClick={handleRetryFailedNodes}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm hover:bg-red-500"
                >
                  <RotateCcw className="h-3 w-3" />
                  仅重试失败项 ({failedNodes.length})
                </button>
              </div>
            </div>
          )}

          <ReactFlow
            nodes={nodes}
            edges={styledEdges}
            nodeTypes={gravityCanvasNodeTypes}
            onNodesChange={(changes) => canvasStore.onNodesChange(changes)}
            onEdgesChange={(changes) => canvasStore.onEdgesChange(changes)}
            onConnect={(conn) => {
              canvasStore.onConnect(conn);
            }}
            onNodeMouseEnter={(_e, node) => {
              if (node.type !== 'GroupFrame') setHoveredNodeId(node.id);
            }}
            onNodeMouseLeave={() => setHoveredNodeId(null)}
            isValidConnection={handleValidConnection}
            onNodeDragStart={() => canvasStore.pushHistory()}
            onMoveEnd={(_e, vp: Viewport) => canvasStore.setViewport(vp)}
            onNodeDoubleClick={(_e, node) => {
              const rec = node as unknown as CanvasNodeRecord;
              if (getNodeVideoUrl(rec) || getNodeImageUrl(rec)) {
                canvasStore.openLightbox(node.id, false);
              }
            }}
            onNodeContextMenu={(e, node) => {
              e.preventDefault();
              setMenu({ node, x: e.clientX, y: e.clientY });
            }}
            onPaneClick={() => {
              setMenu(null);
              setShortcutsOpen(false);
            }}
            defaultViewport={viewport ?? undefined}
            fitView={!viewport}
            fitViewOptions={{ padding: { top: '90px', bottom: '64px', left: '112px', right: '48px' }, minZoom: 0.4, maxZoom: 1 }}
            zoomOnDoubleClick={false}
            selectionMode={SelectionMode.Partial}
            deleteKeyCode={['Backspace', 'Delete']}
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1.6} color="var(--gc-grid)" />
            <MiniMap pannable zoomable maskColor="var(--gc-minimap-mask)" nodeColor="var(--primary)" />
            <Controls showInteractive={false} />
          </ReactFlow>

          {menu && (
            <NodeContextMenu
              node={menu.node}
              x={menu.x}
              y={menu.y}
              onClose={() => setMenu(null)}
            />
          )}

          {reelModalOpen && (
            <Suspense fallback={null}>
              <ReelExportModal onNavigateReview={onNavigateReview} />
            </Suspense>
          )}
          {coverModalOpen && (
            <Suspense fallback={null}>
              <CoverTypographyModal />
            </Suspense>
          )}
          {copyPackOpen && (
            <Suspense fallback={null}>
              <CanvasCopyPackModal
                open={copyPackOpen}
                onClose={() => setCopyPackOpen(false)}
                onNavigateReview={onNavigateReview}
              />
            </Suspense>
          )}
          <CanvasMediaToolsModal onFocusNode={focusNodeById} />
          <CanvasMediaLightbox />
          <CanvasRunConfirmModal
            open={runConfirmOpen}
            nodes={nodes as unknown as CanvasNodeRecord[]}
            edges={edges as unknown as CanvasEdgeRecord[]}
            selectedNodeIds={selectedContent.map((n) => n.id)}
            initialStage={runConfirmStage}
            onClose={() => setRunConfirmOpen(false)}
            onConfirm={(opts) => void executeConfirmedRun(opts)}
          />

          {selectedContent.length >= 2 && (
            <div className="absolute bottom-16 left-1/2 z-[115] -translate-x-1/2">
              <div
                role="toolbar"
                aria-label="多选节点批量操作"
                className="gravity-canvas-panel flex items-center gap-1 rounded-2xl px-3 py-1.5 text-xs shadow-lg"
              >
                <span className="pr-1.5 text-[11px] font-medium text-[var(--gc-muted)]">
                  已选 {selectedContent.length} 项
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (canvasStore.alignSelectedNodes('left') > 0) canvasStore.showToast('已左对齐选中节点', 'info');
                  }}
                  className="rounded-lg p-1.5 text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                  title="左对齐"
                  aria-label="左对齐"
                >
                  <AlignStartVertical className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (canvasStore.alignSelectedNodes('top') > 0) canvasStore.showToast('已顶对齐选中节点', 'info');
                  }}
                  className="rounded-lg p-1.5 text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                  title="顶对齐"
                  aria-label="顶对齐"
                >
                  <AlignStartHorizontal className="h-3.5 w-3.5" />
                </button>
                {selectedContent.length >= 3 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (canvasStore.alignSelectedNodes('distribute-h') > 0) {
                          canvasStore.showToast('已水平等距分布', 'info');
                        }
                      }}
                      className="rounded-lg p-1.5 text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                      title="水平等距分布"
                      aria-label="水平等距分布"
                    >
                      <AlignHorizontalSpaceAround className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (canvasStore.alignSelectedNodes('distribute-v') > 0) {
                          canvasStore.showToast('已垂直等距分布', 'info');
                        }
                      }}
                      className="rounded-lg p-1.5 text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                      title="垂直等距分布"
                      aria-label="垂直等距分布"
                    >
                      <AlignVerticalSpaceAround className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                <div className="mx-1 h-4 w-px bg-[var(--gc-border)]" />
                {selectedRunnableCount > 0 && runState.status !== 'running' && (
                  <button
                    type="button"
                    onClick={() => handleRunAll('selected')}
                    className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-medium text-white shadow-sm hover:bg-emerald-500"
                    title="执行选中节点及其下游"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    执行所选 ({selectedRunnableCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => canvasStore.groupSelectedNodes('新建分区')}
                  className="flex items-center gap-1 rounded-lg bg-[var(--primary-soft)] px-2.5 py-1 font-medium text-[var(--accent-foreground)] hover:opacity-90"
                >
                  <Frame className="h-3.5 w-3.5" />
                  编组
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const count = canvasStore.duplicateNodes(selectedContent);
                    if (count > 0) canvasStore.showToast(`已克隆 ${count} 个节点及内部连线`, 'info');
                  }}
                  className="rounded-lg p-1.5 text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                  title={`克隆选中（保留内部连线 ${IS_MAC ? '⌘D' : 'Ctrl+D'}）`}
                  aria-label="克隆选中"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => canvasStore.deleteNodesByIds(selectedContent.map((n) => n.id))}
                  className="rounded-lg p-1.5 text-red-500 hover:bg-red-500/15"
                  title="删除选中"
                  aria-label="删除选中"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {toast && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-[135] -translate-x-1/2">
              <div
                className={`gravity-canvas-panel flex items-center gap-2 rounded-xl px-4 py-2 text-xs ${
                  toast.type === 'error'
                    ? 'border-red-500/40 text-red-600'
                    : toast.type === 'success'
                      ? 'border-emerald-500/40 text-emerald-600'
                      : 'text-[var(--gc-text)]'
                }`}
              >
                {toast.type === 'error' ? (
                  <AlertCircle className="h-3.5 w-3.5 text-red-500" />
                ) : toast.type === 'success' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Info className="h-3.5 w-3.5 text-[var(--primary)]" />
                )}
                <span>{toast.message}</span>
              </div>
            </div>
          )}
        </div>

        <CanvasStudioDock
          open={dockOpen}
          activeTab={dockTab}
          directorMode={directorMode}
          onChangeDirectorMode={setDirectorMode}
          onChangeTab={setDockTab}
          onClose={() => setDockOpen(false)}
          onFocusNode={focusNodeById}
          onAppliedPlan={() =>
            requestAnimationFrame(() => void reactFlow.fitView({ padding: 0.18, duration: 350 }))
          }
          onRunAll={() => void handleRunAll()}
          onOpenReelEditor={() => canvasStore.setReelModalOpen(true)}
          onAutoLayout={handleAutoLayout}
          onSaveTemplate={() => void handleSaveTemplate()}
          onQuickAdd={(type) => {
            if (type === 'ImageGenNode') {
              addSimpleNode('ImageGenNode', '生图节点', {
                params: { prompt: '', model: 'image-01', aspect_ratio: '9:16' },
                versions: [],
              });
            } else {
              addSimpleNode('VideoGenNode', '生视频节点', {
                params: { prompt: '', model: 'default', duration_seconds: 6, aspect_ratio: '9:16' },
                versions: [],
              });
            }
          }}
        />
      </div>
    </div>
  );
}

function SaveBadge({ status }: { status: CanvasSaveStatus }) {
  if (status === 'saving') {
    return (
      <span className="flex items-center gap-1 text-[11px] text-[var(--gc-muted)]">
        <Loader2 className="h-3 w-3 animate-spin" />
        保存中
      </span>
    );
  }
  if (status === 'saved') {
    return (
      <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-600">
        <Check className="h-3 w-3" />
        已保存
      </span>
    );
  }
  if (status === 'error') {
    return <span className="text-[11px] font-medium text-red-500">保存失败</span>;
  }
  return <span className="text-[11px] text-[var(--gc-muted)]">自动保存</span>;
}
