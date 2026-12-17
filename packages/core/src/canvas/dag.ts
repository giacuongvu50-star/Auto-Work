import {
  getActiveNodeVersion,
  getNodeAudioUrl,
  getNodeImageUrl,
  getNodeVideoUrl,
  type CanvasDetail,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasRunState,
  type CanvasSummary,
  type CanvasViewport,
} from './types';

export const EXECUTABLE_NODE_TYPES = new Set([
  'ImageGenNode',
  'VideoGenNode',
  'SequenceGridNode',
  'AudioCard',
  'FinalCutNode',
]);

export interface CanvasExecutionLayer {
  layerIndex: number;
  label: string;
  nodeIds: string[];
}

export function isExecutableNode(node: CanvasNodeRecord): boolean {
  if (!node.type || !EXECUTABLE_NODE_TYPES.has(node.type)) return false;
  if (node.type === 'AudioCard') {
    const hasText = Boolean((node.data?.text || node.data?.params?.prompt || '').trim());
    return hasText;
  }
  return true;
}

export function isNodeAlreadyCompleted(node: CanvasNodeRecord): boolean {
  if (node.type === 'ImageGenNode' || node.type === 'SequenceGridNode') {
    return Boolean(getActiveNodeVersion(node)?.url || getNodeImageUrl(node));
  }
  if (node.type === 'VideoGenNode' || node.type === 'FinalCutNode') {
    return Boolean(getActiveNodeVersion(node)?.url || getNodeVideoUrl(node));
  }
  if (node.type === 'AudioCard') {
    if (getNodeAudioUrl(node)) return true;
    const text = (node.data?.text || node.data?.params?.prompt || '').trim();
    return !text;
  }
  return true;
}

/** 计算起始节点及其全部下游可达节点 ID 集合（用于「从此节点向下游重跑」） */
export function computeDownstreamNodeIds(
  startNodeId: string,
  nodes: CanvasNodeRecord[],
  edges: CanvasEdgeRecord[]
): Set<string> {
  const validIds = new Set(nodes.map((n) => n.id));
  if (!validIds.has(startNodeId)) return new Set();

  const adj = new Map<string, string[]>();
  for (const id of validIds) adj.set(id, []);
  for (const e of edges) {
    if (e.source === e.target) continue;
    if (adj.has(e.source) && validIds.has(e.target)) {
      adj.get(e.source)!.push(e.target);
    }
  }

  const visited = new Set<string>([startNodeId]);
  const queue: string[] = [startNodeId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const nxt of adj.get(curr) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return visited;
}

/** 按连线拓扑拆分可执行节点层级，同层可并行执行，支持跳过已完成与子图局部重跑 */
export function computeExecutionLayers(
  nodes: CanvasNodeRecord[],
  edges: CanvasEdgeRecord[],
  opts: { forceRerun?: boolean; targetNodeIds?: Set<string> } = {}
): CanvasExecutionLayer[] {
  const executableNodes = nodes.filter((n) => {
    if (!isExecutableNode(n)) return false;
    if (opts.targetNodeIds && !opts.targetNodeIds.has(n.id)) return false;
    if (!opts.forceRerun && isNodeAlreadyCompleted(n)) return false;
    return true;
  });

  if (executableNodes.length === 0) return [];

  const execIds = new Set(executableNodes.map((n) => n.id));
  const fullAdj = new Map<string, string[]>();
  for (const n of nodes) fullAdj.set(n.id, []);
  for (const e of edges) {
    if (e.source === e.target) continue;
    const list = fullAdj.get(e.source);
    if (list) list.push(e.target);
  }

  // 透传非执行节点建立可执行节点间的诱导 DAG
  const execAdj = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();
  for (const id of execIds) {
    execAdj.set(id, new Set());
    inDegree.set(id, 0);
  }

  for (const startId of execIds) {
    const visited = new Set<string>([startId]);
    const queue = [...(fullAdj.get(startId) ?? [])];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      if (execIds.has(curr)) {
        if (!execAdj.get(startId)!.has(curr)) {
          execAdj.get(startId)!.add(curr);
          inDegree.set(curr, (inDegree.get(curr) ?? 0) + 1);
        }
      } else {
        for (const nxt of fullAdj.get(curr) ?? []) {
          if (!visited.has(nxt)) queue.push(nxt);
        }
      }
    }
  }

  const layers: string[][] = [];
  let frontier = Array.from(execIds).filter((id) => (inDegree.get(id) ?? 0) === 0);
  const processed = new Set<string>();

  while (frontier.length > 0) {
    layers.push(frontier);
    const nextFrontier: string[] = [];
    for (const id of frontier) {
      processed.add(id);
      for (const target of execAdj.get(id) ?? []) {
        const nextDeg = (inDegree.get(target) ?? 1) - 1;
        inDegree.set(target, nextDeg);
        if (nextDeg === 0) nextFrontier.push(target);
      }
    }
    frontier = nextFrontier;
  }

  const remaining = Array.from(execIds).filter((id) => !processed.has(id));
  if (remaining.length > 0) {
    layers.push(remaining);
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  return layers.map((nodeIds, idx) => {
    const types = new Set(nodeIds.map((id) => nodeMap.get(id)?.type));
    let label = `第 ${idx + 1} 层任务`;
    if (types.size === 1 && types.has('FinalCutNode')) {
      label = `第 ${idx + 1} 层 · 最终成片合成导出`;
    } else if (types.size === 1 && types.has('VideoGenNode')) {
      label = `第 ${idx + 1} 层 · 视频成片生成`;
    } else if (types.size === 1 && types.has('AudioCard')) {
      label = `第 ${idx + 1} 层 · 配音语音合成`;
    } else if (types.has('SequenceGridNode')) {
      label = `第 ${idx + 1} 层 · 四宫格分镜绘制`;
    } else if (types.has('ImageGenNode') && idx === 0) {
      label = `第 ${idx + 1} 层 · 设定与基础画面生成`;
    } else if (types.has('ImageGenNode')) {
      label = `第 ${idx + 1} 层 · 分镜画面生成`;
    }
    return { layerIndex: idx, label, nodeIds };
  });
}

export type CanvasRunStage = 'all' | 'images_only' | 'selected';

export interface CanvasExecutionPlanSummary {
  runnableNodeIds: string[];
  skippedCompletedCount: number;
  counts: {
    image: number;
    grid: number;
    video: number;
    videoSeconds: number;
    audio: number;
    finalCut: number;
  };
  layers: Array<{ label: string; count: number }>;
}

const IMAGE_STAGE_NODE_TYPES = new Set(['ImageGenNode', 'SequenceGridNode']);

/** 运行前统计待执行范围与预计消耗（供执行确认弹窗透明展示） */
export function buildCanvasExecutionPlan(
  nodes: CanvasNodeRecord[],
  edges: CanvasEdgeRecord[],
  opts: {
    stage?: CanvasRunStage;
    selectedNodeIds?: string[];
    fromNodeId?: string;
    forceRerun?: boolean;
  } = {}
): CanvasExecutionPlanSummary {
  const stage: CanvasRunStage = opts.stage ?? 'all';
  let targetNodeIds: Set<string> | undefined;

  if (opts.fromNodeId) {
    targetNodeIds = computeDownstreamNodeIds(opts.fromNodeId, nodes, edges);
  } else if (stage === 'selected' && opts.selectedNodeIds && opts.selectedNodeIds.length > 0) {
    targetNodeIds = new Set<string>();
    for (const sid of opts.selectedNodeIds) {
      for (const nid of computeDownstreamNodeIds(sid, nodes, edges)) {
        targetNodeIds.add(nid);
      }
    }
  } else if (stage === 'images_only') {
    targetNodeIds = new Set(
      nodes.filter((n) => n.type && IMAGE_STAGE_NODE_TYPES.has(n.type)).map((n) => n.id)
    );
  }

  const candidateExecNodes = nodes.filter((n) => {
    if (!isExecutableNode(n)) return false;
    if (targetNodeIds && !targetNodeIds.has(n.id)) return false;
    return true;
  });

  const skippedCompletedCount = opts.forceRerun
    ? 0
    : candidateExecNodes.filter((n) => isNodeAlreadyCompleted(n)).length;

  const layers = computeExecutionLayers(nodes, edges, {
    forceRerun: Boolean(opts.forceRerun),
    targetNodeIds,
  });

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const runnableNodeIds = layers.flatMap((l) => l.nodeIds);
  const counts = {
    image: 0,
    grid: 0,
    video: 0,
    videoSeconds: 0,
    audio: 0,
    finalCut: 0,
  };

  for (const id of runnableNodeIds) {
    const node = nodeMap.get(id);
    if (!node) continue;
    if (node.type === 'ImageGenNode') {
      counts.image += 1;
    } else if (node.type === 'SequenceGridNode') {
      counts.grid += 1;
    } else if (node.type === 'VideoGenNode') {
      counts.video += 1;
      const dur = Number(node.data?.params?.duration_seconds ?? 5);
      counts.videoSeconds += Number.isFinite(dur) && dur > 0 ? dur : 5;
    } else if (node.type === 'AudioCard') {
      counts.audio += 1;
    } else if (node.type === 'FinalCutNode') {
      counts.finalCut += 1;
    }
  }

  return {
    runnableNodeIds,
    skippedCompletedCount,
    counts,
    layers: layers.map((l) => ({ label: l.label, count: l.nodeIds.length })),
  };
}

/** 零迁移提取画布封面图路径（优先级：成片海报 → 视频缩略图 → 图片节点） */
export function extractCanvasCoverUrl(nodes: CanvasNodeRecord[]): string | null {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;

  const pickThumb = (node: CanvasNodeRecord): string | null => {
    const active = getActiveNodeVersion(node);
    const snap = node.data?.snapshot;
    const candidates = [
      active?.thumbnail_url,
      snap?.thumbnail_url,
      snap?.first_frame_url,
      node.type === 'ImageGenNode' || node.type === 'SequenceGridNode' || node.type === 'ImageCard'
        ? active?.url || snap?.media_url || getNodeImageUrl(node)
        : null,
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim().length > 0) return c.trim();
    }
    return null;
  };

  const priorityGroups = [
    new Set(['FinalCutNode']),
    new Set(['VideoGenNode', 'VideoCard']),
    new Set(['SequenceGridNode', 'ImageGenNode', 'ImageCard']),
  ];

  for (const group of priorityGroups) {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i];
      if (!node?.type || !group.has(node.type)) continue;
      const hit = pickThumb(node);
      if (hit) return hit;
    }
  }
  return null;
}

/** 本地 SQLite 与云端 PostgreSQL 共用的原始画布行契约，防止双端字段漂移 */
export interface CanvasRowLike {
  id: string;
  profileId: string;
  taskId?: string | null;
  name: string;
  isTemplate?: boolean | number | null;
  nodesJson?: unknown;
  edgesJson?: unknown;
  viewportJson?: CanvasViewport | null;
  runStateJson?: CanvasRunState | null;
  finalAssetId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export function buildCanvasSummary(row: CanvasRowLike): CanvasSummary {
  const nodes = Array.isArray(row.nodesJson) ? (row.nodesJson as CanvasNodeRecord[]) : [];
  const edges = Array.isArray(row.edgesJson) ? (row.edgesJson as CanvasEdgeRecord[]) : [];
  return {
    id: row.id,
    profileId: row.profileId,
    taskId: row.taskId ?? null,
    name: row.name,
    isTemplate: Boolean(row.isTemplate),
    nodeCount: nodes.length,
    edgeCount: edges.length,
    finalAssetId: row.finalAssetId ?? null,
    coverUrl: extractCanvasCoverUrl(nodes),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function buildCanvasDetail(row: CanvasRowLike): CanvasDetail {
  return {
    id: row.id,
    profileId: row.profileId,
    taskId: row.taskId ?? null,
    name: row.name,
    isTemplate: Boolean(row.isTemplate),
    nodes: Array.isArray(row.nodesJson) ? (row.nodesJson as CanvasNodeRecord[]) : [],
    edges: Array.isArray(row.edgesJson) ? (row.edgesJson as CanvasEdgeRecord[]) : [],
    viewport: row.viewportJson ?? null,
    runState: row.runStateJson ?? null,
    finalAssetId: row.finalAssetId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
