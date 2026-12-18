/**
 * Gravity 节点式创作画布纯域模型与端口协议（零 React / Electron / Node 依赖）。
 * 供主进程 DAG 执行引擎、服务端 API 与渲染进程画布视图共享。
 */

export type PortDataType = 'image' | 'video' | 'audio' | 'text';

export type CanvasCardNodeType =
  | 'AssetCard'
  | 'ImageCard'
  | 'VideoCard'
  | 'PromptCard'
  | 'AudioCard'
  | 'ImageGenNode'
  | 'VideoGenNode'
  | 'SequenceGridNode'
  | 'FinalCutNode'
  | 'GroupFrame'
  | 'StickyNote';

export type CanvasTaskStatus = 'idle' | 'queued' | 'running' | 'completed' | 'failed';

export type CanvasAccentTone = 'purple' | 'sky' | 'emerald' | 'amber' | 'rose';

export interface CanvasNodeTask {
  status: CanvasTaskStatus;
  label?: string;
  operation_id?: string;
  progress?: number;
  error?: string;
  started_at?: string;
  is_draft?: boolean;
  model?: string;
  prompt?: string;
  duration?: number;
}

export interface CanvasNodeVersion {
  audioGuided?: boolean;
  lipSyncAttempted?: boolean;
  lipSync?: { offsetMs: number; correlation: number; holdAt?: number };
  notePlan?: {key:string;brand?:string;title:string;body:string;hashtags:string[];pages:{heading:string;line:string;scene:string}[]};
  notePage?: number;
  checks?: string;
  id: string;
  /** 相对于 userData/assets/<profileId>/ 的受控路径或资产 URL */
  url: string;
  asset_id?: string | null;
  thumbnail_url?: string | null;
  last_frame_url?: string | null;
  model?: string;
  prompt?: string;
  aspect_ratio?: string;
  duration?: number;
  is_draft?: boolean;
  draft_task_id?: string;
  created_at: string;
}

export type CanvasReelTransition = 'none' | 'fade' | 'dissolve' | 'wipeleft';

export type CanvasSubtitleStyle = 'card' | 'outline' | 'highlight';

export interface CanvasNodeParams {
  prompt?: string;
  model?: string;
  aspect_ratio?: string;
  duration_seconds?: number;
  resolution?: string;
  draft?: boolean;
  camera_fixed?: boolean;
  generate_audio?: boolean;
  speaker?: string;
  emotion?: string;
  voice?: 'male' | 'female';
  speed?: number;
  subtitle?: string;
  audio_url?: string;
  subtitle_style?: CanvasSubtitleStyle;
  trim_start?: number;
  trim_end?: number;
  transition?: CanvasReelTransition;
  transition_duration?: number;
  burn_subtitles?: boolean;
}

export interface CanvasNodeSnapshot {
  name?: string;
  thumbnail_url?: string | null;
  media_url?: string | null;
  first_frame_url?: string | null;
  last_frame_url?: string | null;
  description?: string;
  prompt?: string;
  duration?: number;
  clip_count?: number;
  aspect_ratio?: string;
  model?: string;
  stale?: boolean;
  consistency_score?: number;
  consistency_note?: string;
}

export interface CanvasNodeData {
  [key: string]: unknown;
  ref_type?: string;
  ref_id?: string | null;
  snapshot?: CanvasNodeSnapshot;
  task?: CanvasNodeTask;
  params?: CanvasNodeParams;
  versions?: CanvasNodeVersion[];
  active_version_id?: string;
  text?: string;
  tone?: CanvasAccentTone;
  panelPrompts?: string[];
}

export interface CanvasNodeRecord {
  id: string;
  type: CanvasCardNodeType | string;
  position: { x: number; y: number };
  style?: Record<string, unknown>;
  zIndex?: number;
  selected?: boolean;
  data: CanvasNodeData;
}

export type CanvasEdgeRole =
  | 'reference'
  | 'first_frame'
  | 'last_frame'
  | 'continuity_next'
  | 'ref_audio'
  | 'ref_video'
  | 'prompt'
  | 'generated_from';

export interface CanvasEdgeData {
  [key: string]: unknown;
  portType?: PortDataType;
  role?: CanvasEdgeRole;
}

export interface CanvasEdgeRecord {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
  animated?: boolean;
  style?: Record<string, unknown>;
  data?: CanvasEdgeData;
}

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasRunState {
  status: 'idle' | 'running' | 'completed' | 'failed';
  currentLayer: number;
  totalLayers: number;
  completedCount: number;
  failedCount: number;
  totalCount: number;
  label: string;
  startedAt?: number | null;
  finishedAt?: number | null;
}

export interface CanvasSummary {
  id: string;
  profileId: string;
  taskId: string | null;
  name: string;
  isTemplate: boolean;
  nodeCount: number;
  edgeCount: number;
  finalAssetId: string | null;
  coverUrl?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CanvasDetail {
  id: string;
  profileId: string;
  taskId: string | null;
  name: string;
  isTemplate: boolean;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  viewport: CanvasViewport | null;
  runState: CanvasRunState | null;
  finalAssetId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface DirectorPlanCharacter {
  name: string;
  prompt: string;
}

export interface DirectorPlanScene {
  name: string;
  prompt: string;
}

export interface DirectorPlanShot {
  title: string;
  image_prompt: string;
  video_prompt: string;
  duration_seconds?: number;
  cast?: string[];
  dialogue?: string | null;
  speaker?: string;
  voiceover?: boolean;
}

export interface DirectorPlan {
  title: string;
  characters: DirectorPlanCharacter[];
  scenes: DirectorPlanScene[];
  shots: DirectorPlanShot[];
  source: 'llm' | 'fallback';
}

export const PORT_COLORS: Record<
  PortDataType,
  { bg: string; border: string; stroke: string; label: string }
> = {
  image: {
    bg: '!bg-purple-400',
    border: '!border-purple-200',
    stroke: '#a855f7',
    label: '图片',
  },
  video: {
    bg: '!bg-rose-400',
    border: '!border-rose-200',
    stroke: '#fb7185',
    label: '视频',
  },
  audio: {
    bg: '!bg-cyan-400',
    border: '!border-cyan-200',
    stroke: '#22d3ee',
    label: '音频',
  },
  text: {
    bg: '!bg-amber-400',
    border: '!border-amber-200',
    stroke: '#fbbf24',
    label: '文本',
  },
};

export const SINGLE_SLOT_TARGET_HANDLES = new Set(['first_frame', 'last_frame']);

export const DEFAULT_CANVAS_RUN_STATE: CanvasRunState = {
  status: 'idle',
  currentLayer: 0,
  totalLayers: 0,
  completedCount: 0,
  failedCount: 0,
  totalCount: 0,
  label: '',
  startedAt: null,
  finishedAt: null,
};

export function getNodeSourcePortType(
  nodeType?: string,
  sourceHandle?: string | null
): PortDataType {
  if (sourceHandle === 'last_frame') return 'image';
  switch (nodeType) {
    case 'VideoCard':
    case 'VideoGenNode':
    case 'FinalCutNode':
      return 'video';
    case 'AudioCard':
      return 'audio';
    case 'PromptCard':
      return 'text';
    default:
      return 'image';
  }
}

export function getTargetHandleAcceptedTypes(
  targetNodeType?: string,
  targetHandle?: string | null
): PortDataType[] {
  if (targetNodeType === 'GroupFrame' || targetNodeType === 'StickyNote') {
    return [];
  }

  if (targetHandle) {
    switch (targetHandle) {
      case 'first_frame':
      case 'last_frame':
      case 'ref_images':
        return ['image'];
      case 'ref_videos':
      case 'clips':
        return ['video'];
      case 'ref_audio':
        return ['audio'];
      case 'prompt':
        return ['text'];
      default:
        break;
    }
  }

  switch (targetNodeType) {
    case 'PromptCard':
      return ['text', 'image', 'video'];
    case 'AudioCard':
      return ['text'];
    case 'FinalCutNode':
      return ['video', 'audio'];
    case 'ImageGenNode':
    case 'SequenceGridNode':
      return ['image', 'text'];
    case 'VideoCard':
    case 'VideoGenNode':
      return ['image', 'video', 'text', 'audio'];
    case 'ImageCard':
    case 'AssetCard':
      return ['image', 'text', 'video'];
    default:
      return ['image', 'video', 'audio', 'text'];
  }
}

export function isConnectionAllowed(
  sourceNode: CanvasNodeRecord | undefined,
  targetNode: CanvasNodeRecord | undefined,
  existingEdges: CanvasEdgeRecord[] = [],
  targetHandle?: string | null,
  sourceHandle?: string | null
): boolean {
  if (!sourceNode || !targetNode) return false;
  if (sourceNode.id === targetNode.id) return false;
  if (
    sourceNode.type === 'GroupFrame' ||
    sourceNode.type === 'StickyNote' ||
    targetNode.type === 'GroupFrame' ||
    targetNode.type === 'StickyNote'
  ) {
    return false;
  }

  const sourceType = getNodeSourcePortType(sourceNode.type, sourceHandle);
  const accepted = getTargetHandleAcceptedTypes(targetNode.type, targetHandle);
  if (!accepted.includes(sourceType)) return false;

  const duplicate = existingEdges.some(
    (e) =>
      e.source === sourceNode.id &&
      e.target === targetNode.id &&
      (e.targetHandle ?? null) === (targetHandle ?? null) &&
      (e.sourceHandle ?? null) === (sourceHandle ?? null)
  );
  return !duplicate;
}

export function getActiveNodeVersion(node: CanvasNodeRecord): CanvasNodeVersion | null {
  const versions = node.data?.versions;
  if (!versions || versions.length === 0) return null;
  const activeId = node.data?.active_version_id;
  return versions.find((v) => v.id === activeId) ?? versions[versions.length - 1];
}

export function getNodeImageUrl(node: CanvasNodeRecord): string | null {
  if (node.type === 'ImageGenNode' || node.type === 'SequenceGridNode') {
    const active = getActiveNodeVersion(node);
    if (active?.url) return active.url;
  }
  if (node.type === 'VideoGenNode' || node.type === 'FinalCutNode') {
    const active = getActiveNodeVersion(node);
    if (active?.thumbnail_url) return active.thumbnail_url;
  }
  const snap = node.data?.snapshot;
  if (!snap) return null;
  if (node.type === 'VideoCard' || node.type === 'VideoGenNode' || node.type === 'FinalCutNode') {
    return snap.first_frame_url || snap.thumbnail_url || null;
  }
  return snap.media_url || snap.thumbnail_url || null;
}

export function getNodeLastFrameUrl(node: CanvasNodeRecord): string | null {
  const active = getActiveNodeVersion(node);
  if (active?.last_frame_url) return active.last_frame_url;
  return node.data?.snapshot?.last_frame_url || getNodeImageUrl(node);
}

export function getNodeVideoUrl(node: CanvasNodeRecord): string | null {
  if (node.type === 'VideoGenNode' || node.type === 'FinalCutNode') {
    const active = getActiveNodeVersion(node);
    if (active?.url) return active.url;
    return node.data?.snapshot?.media_url || null;
  }
  if (node.type !== 'VideoCard') return null;
  return node.data?.snapshot?.media_url || null;
}

export function getNodeAudioUrl(node: CanvasNodeRecord): string | null {
  if (node.type !== 'AudioCard') return null;
  return node.data?.snapshot?.media_url || null;
}

export interface ResolvedUpstreamInputs {
  firstFrameUrl: string | null;
  lastFrameUrl: string | null;
  imageUrls: string[];
  videoUrls: string[];
  audioUrls: string[];
  prompts: string[];
  sourceNodes: CanvasNodeRecord[];
}

export function resolveUpstreamInputs(
  targetNodeId: string,
  nodes: CanvasNodeRecord[],
  edges: CanvasEdgeRecord[]
): ResolvedUpstreamInputs {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const incomingEdges = edges.filter((e) => e.target === targetNodeId);

  let firstFrameUrl: string | null = null;
  let continuityFirstFrame: string | null = null;
  let lastFrameUrl: string | null = null;
  const imageUrls: string[] = [];
  const videoNodes: CanvasNodeRecord[] = [];
  const audioUrls: string[] = [];
  const prompts: string[] = [];
  const sourceNodes: CanvasNodeRecord[] = [];

  const seenImages = new Set<string>();
  const seenVideos = new Set<string>();
  const seenAudios = new Set<string>();

  const pushImage = (url: string | null) => {
    if (url && !seenImages.has(url)) {
      seenImages.add(url);
      imageUrls.push(url);
    }
  };

  for (const edge of incomingEdges) {
    const src = nodeMap.get(edge.source);
    if (!src) continue;
    sourceNodes.push(src);

    const snap = src.data?.snapshot;
    const handle = edge.targetHandle ?? null;

    if (edge.sourceHandle === 'last_frame' || edge.data?.role === 'continuity_next') {
      const tailUrl = getNodeLastFrameUrl(src);
      if (tailUrl) continuityFirstFrame = tailUrl;
      continue;
    }

    if (handle === 'first_frame') {
      const imgUrl = getNodeImageUrl(src);
      if (imgUrl) firstFrameUrl = imgUrl;
      continue;
    }

    if (handle === 'last_frame') {
      const imgUrl = getNodeImageUrl(src);
      if (imgUrl) lastFrameUrl = imgUrl;
      continue;
    }

    if (handle === 'ref_audio' || src.type === 'AudioCard') {
      const aUrl = getNodeAudioUrl(src);
      if (aUrl && !seenAudios.has(aUrl)) {
        seenAudios.add(aUrl);
        audioUrls.push(aUrl);
      }
      continue;
    }

    if (handle === 'prompt' || src.type === 'PromptCard') {
      const text = (src.data?.text || snap?.prompt || snap?.description || '').trim();
      if (text) prompts.push(text);
      continue;
    }

    if (
      handle === 'ref_videos' ||
      handle === 'clips' ||
      src.type === 'VideoCard' ||
      src.type === 'VideoGenNode'
    ) {
      const vUrl = getNodeVideoUrl(src);
      if (vUrl && !seenVideos.has(vUrl)) {
        seenVideos.add(vUrl);
        videoNodes.push(src);
      }
      if (handle !== 'ref_videos' && handle !== 'clips') {
        pushImage(getNodeImageUrl(src));
      }
      continue;
    }

    pushImage(getNodeImageUrl(src));
  }

  // 上游视频按空间顺序（自上而下，再从左到右）排序，确保 FinalCutNode 拼接顺序稳定
  videoNodes.sort((a, b) => {
    const dy = a.position.y - b.position.y;
    if (Math.abs(dy) > 40) return dy;
    return a.position.x - b.position.x;
  });
  const videoUrls = videoNodes
    .map((n) => getNodeVideoUrl(n))
    .filter((u): u is string => Boolean(u));

  return {
    firstFrameUrl: continuityFirstFrame ?? firstFrameUrl,
    lastFrameUrl,
    imageUrls,
    videoUrls,
    audioUrls,
    prompts,
    sourceNodes,
  };
}

export interface OrderedVideoClip {
  nodeId: string;
  name: string;
  videoUrl: string;
  posterUrl: string | null;
  duration: number;
  subtitle?: string;
  audioUrl?: string | null;
  trimStart?: number;
  trimEnd?: number;
}

export function collectOrderedVideoClips(
  nodes: CanvasNodeRecord[],
  selectedIds?: Set<string>,
  edges: CanvasEdgeRecord[] = []
): OrderedVideoClip[] {
  const candidates = nodes.filter((n) => {
    if (n.type === 'FinalCutNode') return false;
    if (selectedIds && selectedIds.size > 0 && !selectedIds.has(n.id)) return false;
    return Boolean(getNodeVideoUrl(n));
  });

  candidates.sort((a, b) => {
    const dy = a.position.y - b.position.y;
    const dx = a.position.x - b.position.x;
    if (Math.abs(dx) > 120) return dx;
    return dy;
  });

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return candidates.map((n) => {
    let audioUrl: string | null = n.data?.params?.audio_url?.trim() || null;
    let linkedSubtitle = '';
    if (edges.length > 0) {
      for (const e of edges) {
        if (e.target !== n.id) continue;
        const src = nodeMap.get(e.source);
        if (!src || src.type !== 'AudioCard') continue;
        if (!audioUrl) audioUrl = getNodeAudioUrl(src);
        if (!linkedSubtitle && src.data?.text?.trim()) {
          linkedSubtitle = src.data.text.trim();
        }
      }
    }
    const dur = typeof n.data?.snapshot?.duration === 'number' ? n.data.snapshot.duration : 5;
    const explicitSub = n.data?.params?.subtitle?.trim();
    return {
      nodeId: n.id,
      name: n.data?.snapshot?.name || '视频片段',
      videoUrl: getNodeVideoUrl(n)!,
      posterUrl: getNodeImageUrl(n),
      duration: dur,
      subtitle: explicitSub || linkedSubtitle || undefined,
      audioUrl,
      trimStart: typeof n.data?.params?.trim_start === 'number' ? n.data.params.trim_start : 0,
      trimEnd: typeof n.data?.params?.trim_end === 'number' ? n.data.params.trim_end : dur,
    };
  });
}

export function stripNodesForTemplate(rawNodes: CanvasNodeRecord[]): CanvasNodeRecord[] {
  return rawNodes.map((node) => {
    const data: CanvasNodeData = { ...node.data };
    delete data.task;
    delete data.versions;
    delete data.active_version_id;
    if (data.ref_id !== undefined) data.ref_id = null;
    if (data.snapshot) {
      data.snapshot = {
        ...data.snapshot,
        thumbnail_url: null,
        media_url: null,
        first_frame_url: null,
        last_frame_url: null,
        stale: undefined,
        consistency_score: undefined,
        consistency_note: undefined,
      };
    }
    return { ...node, data };
  });
}

export function inferEdgeRole(
  sourceType: string | undefined,
  targetHandle?: string | null,
  sourceHandle?: string | null
): CanvasEdgeRole {
  if (sourceHandle === 'last_frame') return 'continuity_next';
  if (targetHandle === 'first_frame') return 'first_frame';
  if (targetHandle === 'last_frame') return 'last_frame';
  if (targetHandle === 'ref_audio') return 'ref_audio';
  if (targetHandle === 'ref_videos' || targetHandle === 'clips') return 'ref_video';
  if (targetHandle === 'prompt' || sourceType === 'PromptCard') return 'prompt';
  return 'reference';
}

export function buildTypedEdge(
  sourceNode: CanvasNodeRecord,
  targetNodeId: string,
  role: CanvasEdgeRole = 'reference',
  sourceHandle?: string | null,
  targetHandle?: string | null
): CanvasEdgeRecord {
  const portType = getNodeSourcePortType(sourceNode.type, sourceHandle);
  const color = role === 'continuity_next' ? '#f59e0b' : PORT_COLORS[portType].stroke;
  return {
    id: createEdgeId(sourceNode.id, targetNodeId),
    source: sourceNode.id,
    target: targetNodeId,
    sourceHandle: sourceHandle ?? undefined,
    targetHandle: targetHandle ?? undefined,
    type: 'default',
    animated: role === 'generated_from' || role === 'continuity_next',
    style: { stroke: color, strokeWidth: 2 },
    data: { portType, role },
  };
}

export function createNodeId(prefix: string): string {
  return `node_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createEdgeId(source: string, target: string): string {
  return `e_${source}_${target}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
}

export function createVersionId(): string {
  return `ver_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}
