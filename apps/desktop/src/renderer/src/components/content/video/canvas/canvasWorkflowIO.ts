import type {
  CanvasEdgeRecord,
  CanvasNodeRecord,
  CanvasReelTransition,
  CanvasViewport,
} from '@gravity/core';

export interface SrtClipTimingInput {
  trimStart: number;
  trimEnd: number;
  subtitleText: string;
}

/** 格式化秒数为标准 SRT 时间码 HH:MM:SS,mmm */
export function formatSrtTimestamp(rawSeconds: number): string {
  const msTotal = Math.max(0, Math.round((Number.isFinite(rawSeconds) ? rawSeconds : 0) * 1000));
  const hours = Math.floor(msTotal / 3_600_000);
  const minutes = Math.floor((msTotal % 3_600_000) / 60_000);
  const seconds = Math.floor((msTotal % 60_000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * 按轻剪辑入出点与转场重叠时长生成标准 .srt 字幕文本（可直接导入剪映 / Premiere / 抖音 / B 站）。
 * 无任何有效字幕时返回空字符串。
 */
export function buildReelSrtContent(
  clips: SrtClipTimingInput[],
  transition: CanvasReelTransition = 'none',
  transitionDuration = 0.45
): string {
  if (!clips.length) return '';
  const segDurs = clips.map((c) => Math.max(0.4, (c.trimEnd || 0) - (c.trimStart || 0)));
  const minSegDur = Math.min(...segDurs);
  const useXfade = transition !== 'none' && clips.length >= 2 && minSegDur >= 0.8;
  const txDur = useXfade
    ? Math.max(0.15, Math.min(Number.isFinite(transitionDuration) ? transitionDuration : 0.45, minSegDur * 0.4))
    : 0;

  const entries: string[] = [];
  let cursor = 0;
  let seq = 1;

  for (let i = 0; i < clips.length; i += 1) {
    const dur = segDurs[i];
    const start = i === 0 ? 0 : Math.max(0, cursor - txDur);
    const end = start + dur;
    cursor = end;

    const text = clips[i].subtitleText.trim();
    if (!text) continue;
    // 略微收尾 0.05s 避免与下一镜字幕在转场瞬间重叠
    const displayEnd = i < clips.length - 1 && useXfade ? Math.max(start + 0.25, end - txDur * 0.5) : end;
    entries.push(`${seq}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(displayEnd)}\n${text}`);
    seq += 1;
  }

  return entries.length > 0 ? `${entries.join('\n\n')}\n` : '';
}

export interface GravityCanvasWorkflowExportV1 {
  format: 'gravity-canvas-workflow';
  version: 1;
  exportedAt: string;
  name: string;
  viewport?: CanvasViewport | null;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
}

/** 序列化画布为可分享/备份的 JSON 文本（清理瞬态运行中状态，避免导入后卡死在执行中） */
export function buildCanvasWorkflowExportJson(input: {
  name: string;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  viewport?: CanvasViewport | null;
}): string {
  const cleanNodes: CanvasNodeRecord[] = input.nodes.map((node) => {
    const clonedData = node.data ? { ...node.data } : {};
    if (clonedData.task && (clonedData.task.status === 'running' || clonedData.task.status === 'queued')) {
      clonedData.task = { ...clonedData.task, status: 'idle', progress: 0 };
    }
    return {
      id: node.id,
      type: node.type,
      position: {
        x: Number.isFinite(node.position?.x) ? Math.round(node.position.x) : 0,
        y: Number.isFinite(node.position?.y) ? Math.round(node.position.y) : 0,
      },
      ...(node.style ? { style: node.style } : {}),
      ...(typeof node.zIndex === 'number' ? { zIndex: node.zIndex } : {}),
      data: clonedData,
    };
  });

  const validIds = new Set(cleanNodes.map((n) => n.id));
  const cleanEdges: CanvasEdgeRecord[] = input.edges
    .filter((e) => validIds.has(e.source) && validIds.has(e.target))
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
      ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
      ...(e.type ? { type: e.type } : {}),
    }));

  const payload: GravityCanvasWorkflowExportV1 = {
    format: 'gravity-canvas-workflow',
    version: 1,
    exportedAt: new Date().toISOString(),
    name: input.name.trim() || '未命名画布',
    ...(input.viewport ? { viewport: input.viewport } : {}),
    nodes: cleanNodes,
    edges: cleanEdges,
  };

  return JSON.stringify(payload, null, 2);
}

/** 解析并校验导入的工作流 JSON，自动剔除悬空连线并重置瞬态运行状态 */
export function parseCanvasWorkflowImportJson(
  rawJson: string,
  fallbackName = '导入的工作流'
): {
  name: string;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  viewport?: CanvasViewport | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('JSON 格式无效，请确认选择的是 Gravity 导出的画布工作流文件');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('工作流文件结构无效');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== undefined && obj.format !== 'gravity-canvas-workflow') {
    throw new Error(`不支持的工作流格式：${String(obj.format)}`);
  }
  if (!Array.isArray(obj.nodes)) {
    throw new Error('工作流文件缺少 nodes 节点列表');
  }
  if (obj.nodes.length === 0) {
    throw new Error('工作流文件中没有任何节点');
  }
  if (obj.nodes.length > 200) {
    throw new Error('单次导入节点数不能超过 200 个');
  }

  const seenIds = new Set<string>();
  const nodes: CanvasNodeRecord[] = [];
  for (let i = 0; i < obj.nodes.length; i += 1) {
    const raw = obj.nodes[i] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) {
      throw new Error(`第 ${i + 1} 个节点缺少有效 id`);
    }
    if (typeof raw.type !== 'string' || !raw.type.trim()) {
      throw new Error(`节点 ${raw.id} 缺少有效 type`);
    }
    if (seenIds.has(raw.id)) continue;
    seenIds.add(raw.id);

    const pos = raw.position as Record<string, unknown> | undefined;
    const x = typeof pos?.x === 'number' && Number.isFinite(pos.x) ? pos.x : (i % 4) * 320;
    const y = typeof pos?.y === 'number' && Number.isFinite(pos.y) ? pos.y : Math.floor(i / 4) * 260;
    const rawData =
      raw.data && typeof raw.data === 'object' ? { ...(raw.data as Record<string, unknown>) } : {};
    if (rawData.task && typeof rawData.task === 'object') {
      const task = rawData.task as Record<string, unknown>;
      if (task.status === 'running' || task.status === 'queued') {
        rawData.task = { ...task, status: 'idle', progress: 0 };
      }
    }

    nodes.push({
      id: raw.id,
      type: raw.type,
      position: { x, y },
      ...(raw.style && typeof raw.style === 'object' ? { style: raw.style as Record<string, unknown> } : {}),
      ...(typeof raw.zIndex === 'number' ? { zIndex: raw.zIndex } : {}),
      data: rawData as CanvasNodeRecord['data'],
    });
  }

  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
  const edges: CanvasEdgeRecord[] = [];
  const seenEdgeIds = new Set<string>();
  for (let i = 0; i < Math.min(rawEdges.length, 500); i += 1) {
    const e = rawEdges[i] as Record<string, unknown> | null;
    if (!e || typeof e !== 'object') continue;
    if (typeof e.source !== 'string' || typeof e.target !== 'string') continue;
    if (!seenIds.has(e.source) || !seenIds.has(e.target) || e.source === e.target) continue;
    const edgeId = typeof e.id === 'string' && e.id.trim() ? e.id : `edge_${e.source}_${e.target}_${i}`;
    if (seenEdgeIds.has(edgeId)) continue;
    seenEdgeIds.add(edgeId);
    edges.push({
      id: edgeId,
      source: e.source,
      target: e.target,
      ...(typeof e.sourceHandle === 'string' ? { sourceHandle: e.sourceHandle } : {}),
      ...(typeof e.targetHandle === 'string' ? { targetHandle: e.targetHandle } : {}),
      ...(typeof e.type === 'string' ? { type: e.type } : {}),
    });
  }

  const vpRaw = obj.viewport as Record<string, unknown> | undefined;
  const viewport: CanvasViewport | null =
    vpRaw &&
    typeof vpRaw.x === 'number' &&
    Number.isFinite(vpRaw.x) &&
    typeof vpRaw.y === 'number' &&
    Number.isFinite(vpRaw.y) &&
    typeof vpRaw.zoom === 'number' &&
    Number.isFinite(vpRaw.zoom)
      ? { x: vpRaw.x, y: vpRaw.y, zoom: Math.max(0.2, Math.min(2, vpRaw.zoom)) }
      : null;

  const name =
    typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName.trim() || '导入的工作流';

  return { name, nodes, edges, viewport };
}

export const CANVAS_NODE_TYPE_LABELS: Record<string, string> = {
  ImageGenNode: '生图',
  SequenceGridNode: '四宫格',
  VideoGenNode: '视频',
  AudioCard: '配音/音频',
  FinalCutNode: '最终成片',
  TextCard: '文本/脚本',
  StickyNote: '便签',
  CharacterCard: '角色',
  SceneCard: '场景',
  ImageCard: '图片素材',
  VideoCard: '视频素材',
  StoryboardCard: '分镜卡片',
  GroupFrame: '分区框',
};

export interface CanvasNodeSearchItem {
  id: string;
  name: string;
  typeLabel: string;
  status: string;
  snippet: string;
}

/** 按名称、类型、提示词/字幕/文本或执行状态过滤画布节点（供 Cmd/Ctrl+F 快速定位） */
export function filterCanvasNodesForSearch(
  nodes: CanvasNodeRecord[],
  query: string
): CanvasNodeSearchItem[] {
  const q = query.trim().toLowerCase();
  const out: CanvasNodeSearchItem[] = [];
  for (const node of nodes) {
    if (node.type === 'GroupFrame') continue;
    const typeLabel = CANVAS_NODE_TYPE_LABELS[node.type] ?? node.type;
    const snapshot = (node.data?.snapshot ?? {}) as Record<string, unknown>;
    const name = String(snapshot.name || typeLabel);
    const params = (node.data?.params ?? {}) as Record<string, unknown>;
    const prompt = typeof params.prompt === 'string' ? params.prompt : '';
    const subtitle = typeof params.subtitle === 'string' ? params.subtitle : '';
    const text =
      typeof snapshot.content === 'string'
        ? snapshot.content
        : typeof snapshot.description === 'string'
          ? snapshot.description
          : typeof snapshot.text === 'string'
            ? snapshot.text
            : typeof params.text === 'string'
              ? params.text
              : '';
    const status = String(node.data?.task?.status ?? 'idle');
    const statusZh =
      status === 'failed'
        ? '失败'
        : status === 'running'
          ? '执行中'
          : status === 'completed'
            ? '已完成'
            : status === 'queued'
              ? '排队中'
              : '待运行';
    const haystack = `${name} ${typeLabel} ${prompt} ${subtitle} ${text} ${status} ${statusZh}`.toLowerCase();
    if (q && !haystack.includes(q)) continue;
    const rawSnippet = subtitle || prompt || text || '';
    out.push({
      id: node.id,
      name,
      typeLabel,
      status,
      snippet: rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 64),
    });
  }
  return out;
}
