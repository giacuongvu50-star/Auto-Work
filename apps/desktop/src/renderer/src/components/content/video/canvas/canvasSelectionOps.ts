import { createNodeId } from '@gravity/core';
import type { FlowCanvasEdge, FlowCanvasNode } from './canvasStore';

export type CanvasAlignMode = 'left' | 'top' | 'distribute-h' | 'distribute-v';

export interface ClonedSubgraphResult {
  nodes: FlowCanvasNode[];
  edges: FlowCanvasEdge[];
}

/**
 * 克隆一组节点及其彼此之间的内部连线，并重映射新 ID。
 * 外部连线不随克隆带出，同时清理进行中的运行态标记。
 */
export function cloneSubgraph(
  targets: FlowCanvasNode[],
  allEdges: FlowCanvasEdge[],
  offset: { x: number; y: number } = { x: 48, y: 48 }
): ClonedSubgraphResult {
  if (targets.length === 0) return { nodes: [], edges: [] };

  const idMap = new Map<string, string>();
  const nodes: FlowCanvasNode[] = targets.map((orig) => {
    const newId = createNodeId(String(orig.type || 'node').toLowerCase());
    idMap.set(orig.id, newId);
    const cloned = structuredClone(orig);
    if (cloned.data?.task && (cloned.data.task.status === 'running' || cloned.data.task.status === 'queued')) {
      cloned.data.task = undefined;
    }
    return {
      ...cloned,
      id: newId,
      position: {
        x: Math.round(orig.position.x + offset.x),
        y: Math.round(orig.position.y + offset.y),
      },
      selected: true,
    };
  });

  const stamp = Date.now().toString(36);
  const edges: FlowCanvasEdge[] = [];
  let idx = 0;
  for (const edge of allEdges) {
    const nextSource = idMap.get(edge.source);
    const nextTarget = idMap.get(edge.target);
    if (!nextSource || !nextTarget) continue;
    const clonedEdge = structuredClone(edge);
    edges.push({
      ...clonedEdge,
      id: `edge_${nextSource}_${nextTarget}_${stamp}_${idx++}`,
      source: nextSource,
      target: nextTarget,
      selected: false,
    });
  }

  return { nodes, edges };
}

/**
 * 计算选中节点的对齐 / 等距分布目标坐标。
 * 仅返回发生位移的节点映射；若不足最小节点数则返回空 Map。
 */
export function computeAlignedPositions(
  targets: FlowCanvasNode[],
  mode: CanvasAlignMode
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (targets.length < 2) return result;

  if (mode === 'left') {
    const minX = Math.round(Math.min(...targets.map((n) => n.position.x)));
    for (const n of targets) {
      if (Math.round(n.position.x) !== minX) {
        result.set(n.id, { x: minX, y: Math.round(n.position.y) });
      }
    }
    return result;
  }

  if (mode === 'top') {
    const minY = Math.round(Math.min(...targets.map((n) => n.position.y)));
    for (const n of targets) {
      if (Math.round(n.position.y) !== minY) {
        result.set(n.id, { x: Math.round(n.position.x), y: minY });
      }
    }
    return result;
  }

  if (targets.length < 3) return result;

  if (mode === 'distribute-h') {
    const sorted = [...targets].sort((a, b) => a.position.x - b.position.x);
    const firstX = sorted[0].position.x;
    const lastX = sorted[sorted.length - 1].position.x;
    const step = (lastX - firstX) / (sorted.length - 1);
    sorted.forEach((n, i) => {
      const nextX = Math.round(firstX + step * i);
      if (Math.round(n.position.x) !== nextX) {
        result.set(n.id, { x: nextX, y: Math.round(n.position.y) });
      }
    });
    return result;
  }

  if (mode === 'distribute-v') {
    const sorted = [...targets].sort((a, b) => a.position.y - b.position.y);
    const firstY = sorted[0].position.y;
    const lastY = sorted[sorted.length - 1].position.y;
    const step = (lastY - firstY) / (sorted.length - 1);
    sorted.forEach((n, i) => {
      const nextY = Math.round(firstY + step * i);
      if (Math.round(n.position.y) !== nextY) {
        result.set(n.id, { x: Math.round(n.position.x), y: nextY });
      }
    });
    return result;
  }

  return result;
}
