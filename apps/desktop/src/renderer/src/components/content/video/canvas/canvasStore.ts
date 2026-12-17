import { useSyncExternalStore } from 'react';
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import {
  applyCanvasAgentActionsToGraph,
  buildTypedEdge,
  computeAutoLayoutPositions,
  computeBoundingFrame,
  createNodeId,
  DEFAULT_CANVAS_RUN_STATE,
  inferEdgeRole,
  isConnectionAllowed,
  SINGLE_SLOT_TARGET_HANDLES,
  type ApplyCanvasAgentActionsResult,
  type CanvasAgentAction,
  type CanvasDetail,
  type CanvasEdgeData,
  type CanvasEdgeRecord,
  type CanvasNodeData,
  type CanvasNodeRecord,
  type CanvasRunState,
} from '@gravity/core';
import {
  cloneSubgraph,
  computeAlignedPositions,
  type CanvasAlignMode,
} from './canvasSelectionOps';

export type FlowCanvasNode = Node<CanvasNodeData>;
export type FlowCanvasEdge = Edge<CanvasEdgeData>;
export type CanvasSaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type CanvasMediaToolTab = 'title-card' | 'trim' | 'crop' | 'extract-audio';

export interface CanvasMediaToolModalState {
  tab: CanvasMediaToolTab;
  sourceNodeId?: string | null;
}

export interface CanvasToast {
  id: number;
  message: string;
  type: 'info' | 'success' | 'error';
}

interface HistorySnapshot {
  nodes: FlowCanvasNode[];
  edges: FlowCanvasEdge[];
}

export interface CanvasLightboxState {
  nodeId: string;
  compare?: boolean;
}

export interface CanvasClipboard {
  nodes: FlowCanvasNode[];
  edges: FlowCanvasEdge[];
  pasteCount: number;
}

export interface CanvasEditorState {
  canvasId: string | null;
  taskId: string | null;
  name: string;
  nodes: FlowCanvasNode[];
  edges: FlowCanvasEdge[];
  viewport: Viewport | null;
  runState: CanvasRunState;
  saveStatus: CanvasSaveStatus;
  past: HistorySnapshot[];
  future: HistorySnapshot[];
  clipboard: CanvasClipboard | null;
  toast: CanvasToast | null;
  reelModalOpen: boolean;
  mediaToolModal: CanvasMediaToolModalState | null;
  lightbox: CanvasLightboxState | null;
  coverModalNodeId: string | null;
}

const MAX_HISTORY = 50;

function initialState(): CanvasEditorState {
  return {
    canvasId: null,
    taskId: null,
    name: '',
    nodes: [],
    edges: [],
    viewport: null,
    runState: { ...DEFAULT_CANVAS_RUN_STATE },
    saveStatus: 'idle',
    past: [],
    future: [],
    clipboard: null,
    toast: null,
    reelModalOpen: false,
    mediaToolModal: null,
    lightbox: null,
    coverModalNodeId: null,
  };
}

let state: CanvasEditorState = initialState();
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function notify(): void {
  listeners.forEach((l) => l());
}

function setState(updater: Partial<CanvasEditorState> | ((prev: CanvasEditorState) => CanvasEditorState)): void {
  state = typeof updater === 'function' ? updater(state) : { ...state, ...updater };
  notify();
}

function cloneSnap(nodes: FlowCanvasNode[], edges: FlowCanvasEdge[]): HistorySnapshot {
  return {
    nodes: structuredClone(nodes),
    edges: structuredClone(edges),
  };
}

function toNodeRecords(nodes: FlowCanvasNode[]): CanvasNodeRecord[] {
  return nodes.map((n) => ({
    id: n.id,
    type: n.type || 'ImageCard',
    position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    style: n.style as Record<string, unknown> | undefined,
    zIndex: n.zIndex,
    data: n.data ?? {},
  }));
}

function toEdgeRecords(edges: FlowCanvasEdge[]): CanvasEdgeRecord[] {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    type: e.type,
    animated: e.animated,
    style: e.style as Record<string, unknown> | undefined,
    data: e.data,
  }));
}

export const canvasStore = {
  getState: (): CanvasEditorState => state,

  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  hydrate(detail: CanvasDetail): void {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    setState({
      canvasId: detail.id,
      taskId: detail.taskId,
      name: detail.name,
      nodes: (detail.nodes ?? []).map((n) => ({
        ...n,
        data: n.data ?? {},
      })) as FlowCanvasNode[],
      edges: (detail.edges ?? []) as FlowCanvasEdge[],
      viewport: detail.viewport ?? null,
      runState: detail.runState ?? { ...DEFAULT_CANVAS_RUN_STATE },
      saveStatus: 'saved',
      past: [],
      future: [],
    });
  },

  reset(): void {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    setState(initialState());
  },

  showToast(message: string, type: CanvasToast['type'] = 'info'): void {
    if (toastTimer) clearTimeout(toastTimer);
    setState({ toast: { id: Date.now(), message, type } });
    toastTimer = setTimeout(() => {
      setState({ toast: null });
    }, 3600);
  },

  pushHistory(): void {
    const snap = cloneSnap(state.nodes, state.edges);
    setState({
      past: [...state.past.slice(-(MAX_HISTORY - 1)), snap],
      future: [],
    });
  },

  undo(): void {
    if (state.past.length === 0) return;
    const prev = state.past[state.past.length - 1];
    const current = cloneSnap(state.nodes, state.edges);
    setState({
      nodes: prev.nodes,
      edges: prev.edges,
      past: state.past.slice(0, -1),
      future: [current, ...state.future.slice(0, MAX_HISTORY - 1)],
    });
    canvasStore.scheduleSave();
  },

  redo(): void {
    if (state.future.length === 0) return;
    const next = state.future[0];
    const current = cloneSnap(state.nodes, state.edges);
    setState({
      nodes: next.nodes,
      edges: next.edges,
      past: [...state.past.slice(-(MAX_HISTORY - 1)), current],
      future: state.future.slice(1),
    });
    canvasStore.scheduleSave();
  },

  setName(name: string): void {
    setState({ name });
    canvasStore.scheduleSave();
  },

  setViewport(viewport: Viewport): void {
    setState({ viewport });
    canvasStore.scheduleSave();
  },

  setRunState(runState: CanvasRunState): void {
    setState({ runState });
  },

  setReelModalOpen(open: boolean): void {
    setState({ reelModalOpen: open });
  },

  openMediaTool(tab: CanvasMediaToolTab, sourceNodeId?: string | null): void {
    setState({ mediaToolModal: { tab, sourceNodeId: sourceNodeId ?? null } });
  },

  openLightbox(nodeId: string, compare = false): void {
    setState({ lightbox: { nodeId, compare } });
  },

  closeLightbox(): void {
    setState({ lightbox: null });
  },

  deleteNodeVersion(nodeId: string, versionId: string): void {
    canvasStore.updateNodeData(nodeId, (prev) => {
      const list = prev.versions ?? [];
      if (list.length <= 1) return prev;
      const remaining = list.filter((v) => v.id !== versionId);
      const nextActive =
        prev.active_version_id === versionId
          ? remaining[remaining.length - 1]
          : remaining.find((v) => v.id === prev.active_version_id) ?? remaining[remaining.length - 1];
      return {
        ...prev,
        versions: remaining,
        active_version_id: nextActive?.id,
        snapshot: nextActive
          ? {
              ...prev.snapshot,
              media_url: nextActive.url,
              ...(nextActive.thumbnail_url ? { thumbnail_url: nextActive.thumbnail_url } : {}),
              ...(nextActive.last_frame_url ? { last_frame_url: nextActive.last_frame_url } : {}),
              ...(nextActive.duration ? { duration: nextActive.duration } : {}),
            }
          : prev.snapshot,
      };
    });
  },

  closeMediaTool(): void {
    setState({ mediaToolModal: null });
  },

  onNodesChange(changes: NodeChange<FlowCanvasNode>[]): void {
    const hasRemove = changes.some((c) => c.type === 'remove');
    const hasMeaningful = changes.some(
      (c) => c.type === 'remove' || c.type === 'add' || (c.type === 'position' && c.dragging === false)
    );
    if (hasRemove) canvasStore.pushHistory();
    setState((prev) => ({ ...prev, nodes: applyNodeChanges(changes, prev.nodes) }));
    if (hasMeaningful) canvasStore.scheduleSave();
  },

  onEdgesChange(changes: EdgeChange<FlowCanvasEdge>[]): void {
    const hasRemove = changes.some((c) => c.type === 'remove');
    const hasMeaningful = changes.some((c) => c.type !== 'select');
    if (hasRemove) canvasStore.pushHistory();
    setState((prev) => ({ ...prev, edges: applyEdgeChanges(changes, prev.edges) }));
    if (hasMeaningful) canvasStore.scheduleSave();
  },

  onConnect(connection: Connection): boolean {
    if (!connection.source || !connection.target) return false;
    const nodeRecords = toNodeRecords(state.nodes);
    const edgeRecords = toEdgeRecords(state.edges);
    const src = nodeRecords.find((n) => n.id === connection.source);
    const tgt = nodeRecords.find((n) => n.id === connection.target);

    if (!isConnectionAllowed(src, tgt, edgeRecords, connection.targetHandle, connection.sourceHandle)) {
      canvasStore.showToast('端口类型不匹配或已存在相同连线', 'info');
      return false;
    }

    canvasStore.pushHistory();
    const targetHandle = connection.targetHandle ?? null;
    const role = inferEdgeRole(src!.type, targetHandle, connection.sourceHandle);
    const edge = buildTypedEdge(src!, tgt!.id, role, connection.sourceHandle, targetHandle) as FlowCanvasEdge;

    setState((prev) => {
      const filtered =
        targetHandle && SINGLE_SLOT_TARGET_HANDLES.has(targetHandle)
          ? prev.edges.filter(
              (e) => !(e.target === tgt!.id && (e.targetHandle ?? null) === targetHandle)
            )
          : prev.edges;
      return { ...prev, edges: [...filtered, edge] };
    });
    canvasStore.scheduleSave();
    return true;
  },

  addNode(node: FlowCanvasNode): void {
    canvasStore.pushHistory();
    setState((prev) => ({ ...prev, nodes: [...prev.nodes, node] }));
    canvasStore.scheduleSave();
  },

  selectOnlyNode(nodeId: string | null): void {
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => ({
        ...n,
        selected: nodeId !== null && n.id === nodeId,
      })),
    }));
  },

  selectAllNodes(): number {
    let count = 0;
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        const selectable = n.type !== 'GroupFrame';
        if (selectable) count += 1;
        return { ...n, selected: selectable };
      }),
    }));
    return count;
  },

  clearSelection(): void {
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
      edges: prev.edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
    }));
  },

  addNodesAndEdges(newNodes: FlowCanvasNode[], newEdges: FlowCanvasEdge[]): void {
    canvasStore.pushHistory();
    setState((prev) => ({
      ...prev,
      nodes: [...prev.nodes, ...newNodes],
      edges: [...prev.edges, ...newEdges],
    }));
    canvasStore.scheduleSave();
  },

  insertLinkedNode(
    sourceId: string,
    newNode: FlowCanvasNode,
    targetHandle?: string | null,
    sourceHandle?: string | null
  ): void {
    const src = toNodeRecords(state.nodes).find((n) => n.id === sourceId);
    canvasStore.pushHistory();
    const role = inferEdgeRole(src?.type, targetHandle ?? null, sourceHandle ?? null);
    const newEdge = src
      ? (buildTypedEdge(src, newNode.id, role, sourceHandle ?? null, targetHandle ?? null) as FlowCanvasEdge)
      : null;
    setState((prev) => ({
      ...prev,
      nodes: [
        ...prev.nodes.map((n) => ({ ...n, selected: false })),
        { ...newNode, selected: true },
      ],
      edges: newEdge ? [...prev.edges, newEdge] : prev.edges,
    }));
    canvasStore.scheduleSave();
  },

  connectAllVideosToFinalCut(finalCutId: string): number {
    const nodeRecords = toNodeRecords(state.nodes);
    const edgeRecords = toEdgeRecords(state.edges);
    const target = nodeRecords.find((n) => n.id === finalCutId);
    if (!target) return 0;

    const videoSources = nodeRecords
      .filter((n) => n.id !== finalCutId && (n.type === 'VideoGenNode' || n.type === 'VideoCard'))
      .sort((a, b) => (Math.abs(a.position.y - b.position.y) > 40 ? a.position.y - b.position.y : a.position.x - b.position.x));

    const newEdges: FlowCanvasEdge[] = [];
    for (const src of videoSources) {
      if (isConnectionAllowed(src, target, [...edgeRecords, ...toEdgeRecords(newEdges)], 'clips', 'video')) {
        newEdges.push(buildTypedEdge(src, finalCutId, 'ref_video', 'video', 'clips') as FlowCanvasEdge);
      }
    }
    if (newEdges.length === 0) return 0;
    canvasStore.pushHistory();
    setState((prev) => ({
      ...prev,
      edges: [...prev.edges, ...newEdges],
    }));
    canvasStore.scheduleSave();
    return newEdges.length;
  },

  applyAgentActions(actions: CanvasAgentAction[]): ApplyCanvasAgentActionsResult {
    const res = applyCanvasAgentActionsToGraph(
      toNodeRecords(state.nodes),
      toEdgeRecords(state.edges),
      actions
    );
    const hasGraphMutation =
      res.addedNodeIds.length > 0 ||
      res.updatedNodeIds.length > 0 ||
      res.shouldAutoLayout ||
      res.edges.length !== state.edges.length;
    if (hasGraphMutation) {
      canvasStore.pushHistory();
      const focusId = res.addedNodeIds[0] ?? res.updatedNodeIds[0] ?? null;
      setState((prev) => ({
        ...prev,
        nodes: res.nodes.map((n) => ({
          ...n,
          selected: focusId ? n.id === focusId : false,
        })) as FlowCanvasNode[],
        edges: res.edges as FlowCanvasEdge[],
      }));
      canvasStore.scheduleSave();
    }
    if (res.openReelEditor) {
      setState({ reelModalOpen: true });
    }
    return res;
  },

  updateNodeData(nodeId: string, updater: (prev: CanvasNodeData) => CanvasNodeData): void {
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, data: updater(n.data ?? {}) } : n)),
    }));
    canvasStore.scheduleSave();
  },

  applyServerNodeData(nodeId: string, data: CanvasNodeData): void {
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, data } : n)),
    }));
  },

  setActiveNodeVersion(nodeId: string, versionId: string): void {
    canvasStore.updateNodeData(nodeId, (prev) => {
      const ver = (prev.versions ?? []).find((v) => v.id === versionId);
      if (!ver) return prev;
      return {
        ...prev,
        active_version_id: ver.id,
        snapshot: {
          ...prev.snapshot,
          media_url: ver.url,
          thumbnail_url: ver.thumbnail_url ?? ver.url,
          ...(ver.last_frame_url ? { last_frame_url: ver.last_frame_url } : {}),
          ...(ver.duration ? { duration: ver.duration } : {}),
        },
      };
    });
  },

  deleteNodesByIds(ids: string[]): void {
    if (ids.length === 0) return;
    const setIds = new Set(ids);
    canvasStore.pushHistory();
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => !setIds.has(n.id)),
      edges: prev.edges.filter((e) => !setIds.has(e.source) && !setIds.has(e.target)),
    }));
    canvasStore.scheduleSave();
  },

  duplicateNodes(targets: FlowCanvasNode[]): number {
    if (targets.length === 0) return 0;
    canvasStore.pushHistory();
    const { nodes: copies, edges: copiedEdges } = cloneSubgraph(targets, state.edges, { x: 48, y: 48 });
    setState((prev) => ({
      ...prev,
      nodes: [...prev.nodes.map((n) => ({ ...n, selected: false })), ...copies],
      edges: [...prev.edges, ...copiedEdges],
    }));
    canvasStore.scheduleSave();
    return copies.length;
  },

  copySelectedNodes(): number {
    const selected = state.nodes.filter((n) => n.selected && n.type !== 'GroupFrame');
    if (selected.length === 0) return 0;
    const selectedIds = new Set(selected.map((n) => n.id));
    const internalEdges = state.edges.filter((e) => selectedIds.has(e.source) && selectedIds.has(e.target));
    setState({
      clipboard: {
        nodes: structuredClone(selected),
        edges: structuredClone(internalEdges),
        pasteCount: 0,
      },
    });
    return selected.length;
  },

  pasteClipboard(): number {
    const clip = state.clipboard;
    if (!clip || clip.nodes.length === 0) return 0;
    const nextPasteCount = clip.pasteCount + 1;
    const delta = nextPasteCount * 48;
    const { nodes: pastedNodes, edges: pastedEdges } = cloneSubgraph(clip.nodes, clip.edges, {
      x: delta,
      y: delta,
    });
    canvasStore.pushHistory();
    setState((prev) => ({
      ...prev,
      nodes: [...prev.nodes.map((n) => ({ ...n, selected: false })), ...pastedNodes],
      edges: [...prev.edges, ...pastedEdges],
      clipboard: { ...clip, pasteCount: nextPasteCount },
    }));
    canvasStore.scheduleSave();
    return pastedNodes.length;
  },

  alignSelectedNodes(mode: CanvasAlignMode): number {
    const selected = state.nodes.filter((n) => n.selected && n.type !== 'GroupFrame');
    const posMap = computeAlignedPositions(selected, mode);
    if (posMap.size === 0) return 0;
    canvasStore.pushHistory();
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        const nextPos = posMap.get(n.id);
        return nextPos ? { ...n, position: nextPos } : n;
      }),
    }));
    canvasStore.scheduleSave();
    return posMap.size;
  },

  autoLayout(): void {
    canvasStore.pushHistory();
    const posMap = computeAutoLayoutPositions(toNodeRecords(state.nodes), toEdgeRecords(state.edges));
    setState((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        const nextPos = posMap.get(n.id);
        return nextPos ? { ...n, position: nextPos } : n;
      }),
    }));
    canvasStore.scheduleSave();
  },

  groupSelectedNodes(title = '新建分区'): void {
    const selected = state.nodes.filter((n) => n.selected && n.type !== 'GroupFrame');
    const bounds = computeBoundingFrame(toNodeRecords(selected));
    if (!bounds) return;
    canvasStore.addNode({
      id: createNodeId('group'),
      type: 'GroupFrame',
      position: { x: bounds.x, y: bounds.y },
      style: { width: bounds.width, height: bounds.height },
      zIndex: -1,
      data: { tone: 'purple', snapshot: { name: title } },
    });
  },

  hasPendingSave(): boolean {
    return Boolean(saveTimer) || state.saveStatus === 'saving';
  },

  openCoverModal(nodeId: string): void {
    setState({ coverModalNodeId: nodeId });
  },

  closeCoverModal(): void {
    setState({ coverModalNodeId: null });
  },

  scheduleSave(): void {
    if (!state.canvasId) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void canvasStore.flushSave();
    }, 800);
  },

  async flushSave(): Promise<void> {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const id = state.canvasId;
    if (!id || !window.gravity?.canvas) return;
    setState({ saveStatus: 'saving' });
    try {
      await window.gravity.canvas.update(id, {
        name: state.name,
        nodes: toNodeRecords(state.nodes),
        edges: toEdgeRecords(state.edges),
        viewport: state.viewport,
      });
      setState({ saveStatus: 'saved' });
    } catch {
      setState({ saveStatus: 'error' });
    }
  },
};

export function useCanvasSelector<T>(selector: (s: CanvasEditorState) => T): T {
  return useSyncExternalStore(
    canvasStore.subscribe,
    () => selector(canvasStore.getState()),
    () => selector(canvasStore.getState())
  );
}
