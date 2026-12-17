import type { CanvasEdgeRecord, CanvasNodeRecord } from './types';

const DEFAULT_WIDTH = 280;
const DEFAULT_HEIGHT = 240;

function estimateNodeSize(node: CanvasNodeRecord): { width: number; height: number } {
  const styleW = typeof node.style?.width === 'number' ? node.style.width : null;
  const styleH = typeof node.style?.height === 'number' ? node.style.height : null;
  if (styleW && styleH) return { width: styleW, height: styleH };

  switch (node.type) {
    case 'ImageGenNode':
    case 'SequenceGridNode':
      return { width: 320, height: 420 };
    case 'VideoGenNode':
      return { width: 340, height: 450 };
    case 'FinalCutNode':
      return { width: 350, height: 340 };
    case 'PromptCard':
    case 'StickyNote':
      return { width: 250, height: 190 };
    case 'AudioCard':
      return { width: 280, height: 220 };
    default:
      return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }
}

/** 按拓扑层级从左到右自动排版（忽略 GroupFrame 分区背景框） */
export function computeAutoLayoutPositions(
  nodes: CanvasNodeRecord[],
  edges: CanvasEdgeRecord[],
  options: { startX?: number; startY?: number; columnGap?: number; rowGap?: number } = {}
): Map<string, { x: number; y: number }> {
  const startX = options.startX ?? 80;
  const startY = options.startY ?? 100;
  const columnGap = options.columnGap ?? 120;
  const rowGap = options.rowGap ?? 56;

  const contentNodes = nodes.filter((n) => n.type !== 'GroupFrame');
  const nodeIds = new Set(contentNodes.map((n) => n.id));
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of contentNodes) {
    adj.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const e of edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target) || e.source === e.target) continue;
    adj.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const level = new Map<string, number>();
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      level.set(id, 0);
      queue.push(id);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLv = level.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      level.set(next, Math.max(level.get(next) ?? 0, currLv + 1));
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  // 处理有环残留节点
  for (const n of contentNodes) {
    if (!level.has(n.id)) level.set(n.id, 0);
  }

  const columns = new Map<number, CanvasNodeRecord[]>();
  for (const n of contentNodes) {
    const col = level.get(n.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(n);
    columns.set(col, list);
  }

  const sortedCols = Array.from(columns.keys()).sort((a, b) => a - b);
  const positions = new Map<string, { x: number; y: number }>();

  let currX = startX;
  for (const colIdx of sortedCols) {
    const list = columns.get(colIdx)!;
    list.sort((a, b) => a.position.y - b.position.y);

    let maxColWidth = DEFAULT_WIDTH;
    let currY = startY;
    for (const n of list) {
      const sz = estimateNodeSize(n);
      maxColWidth = Math.max(maxColWidth, sz.width);
      positions.set(n.id, { x: currX, y: currY });
      currY += sz.height + rowGap;
    }
    currX += maxColWidth + columnGap;
  }

  return positions;
}

/** 计算包围一组选中节点的 GroupFrame 外接矩形 */
export function computeBoundingFrame(
  selectedNodes: CanvasNodeRecord[],
  padding = 40
): { x: number; y: number; width: number; height: number } | null {
  const targets = selectedNodes.filter((n) => n.type !== 'GroupFrame');
  if (targets.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of targets) {
    const sz = estimateNodeSize(n);
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + sz.width);
    maxY = Math.max(maxY, n.position.y + sz.height);
  }

  return {
    x: Math.round(minX - padding),
    y: Math.round(minY - padding - 26),
    width: Math.round(Math.max(340, maxX - minX + padding * 2)),
    height: Math.round(Math.max(260, maxY - minY + padding * 2 + 26)),
  };
}
