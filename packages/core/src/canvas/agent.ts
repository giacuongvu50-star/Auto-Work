import type { PlanTask, Profile } from '../types';
import { buildGraphFromDirectorPlan, fallbackDirectorPlan } from './directorBlueprints';
import { computeAutoLayoutPositions } from './layout';
import {
  buildTypedEdge,
  createNodeId,
  getNodeImageUrl,
  getNodeVideoUrl,
  inferEdgeRole,
  isConnectionAllowed,
  SINGLE_SLOT_TARGET_HANDLES,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type DirectorPlan,
} from './types';

export type CanvasAgentCreatableNodeType =
  | 'PromptCard'
  | 'ImageGenNode'
  | 'VideoGenNode'
  | 'SequenceGridNode'
  | 'AudioCard'
  | 'FinalCutNode';

export type CanvasAgentAction =
  | {
      type: 'create_node';
      tempId?: string;
      nodeType: CanvasAgentCreatableNodeType;
      name: string;
      prompt?: string;
      text?: string;
      aspectRatio?: string;
      durationSeconds?: number;
      voice?: 'male' | 'female';
      connectFromNodeId?: string;
      sourceHandle?: string;
      targetHandle?: string;
    }
  | {
      type: 'update_node_prompt';
      nodeId: string;
      name?: string;
      prompt?: string;
      text?: string;
    }
  | {
      type: 'connect_nodes';
      sourceId: string;
      targetId: string;
      sourceHandle?: string;
      targetHandle?: string;
    }
  | {
      type: 'apply_director_plan';
      plan: DirectorPlan;
      aspectRatio?: '9:16' | '16:9';
      continuityChain?: boolean;
    }
  | { type: 'auto_layout' }
  | { type: 'open_reel_editor' };

export interface CanvasAgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  source?: 'llm' | 'fallback';
  actions?: CanvasAgentAction[];
  applied?: boolean;
  appliedSummary?: string;
}

export interface CanvasAgentChatRequest {
  canvasId: string;
  message: string;
  selectedNodeIds?: string[];
  nodes?: CanvasNodeRecord[];
  edges?: CanvasEdgeRecord[];
}

export interface CanvasAgentChatResponse {
  assistantMessage: CanvasAgentMessage;
  history: CanvasAgentMessage[];
}

const CREATABLE_NODE_TYPES = new Set<CanvasAgentCreatableNodeType>([
  'PromptCard',
  'ImageGenNode',
  'VideoGenNode',
  'SequenceGridNode',
  'AudioCard',
  'FinalCutNode',
]);

export function createCanvasAgentMessageId(role: 'user' | 'assistant'): string {
  return `cmsg_${role}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function buildProfileContextSummary(
  profile: Profile | null | undefined,
  task?: PlanTask | null
): string {
  const lines: string[] = [];
  if (profile) {
    if (profile.kind === 'product') {
      lines.push(`业务轨道：A 线产品推广（产品名：${profile.name}）`);
      if (profile.problem) lines.push(`核心痛点：${profile.problem.slice(0, 140)}`);
      if (profile.targetUsers) lines.push(`目标用户：${profile.targetUsers.slice(0, 120)}`);
      if (profile.scenarios) lines.push(`使用场景：${profile.scenarios.slice(0, 120)}`);
      if (profile.differentiation) lines.push(`差异卖点：${profile.differentiation.slice(0, 120)}`);
    } else {
      lines.push(`业务轨道：B 线个人起号（昵称：${profile.name}）`);
      if (profile.background) lines.push(`背景人设：${profile.background.slice(0, 120)}`);
      if (profile.strengths) lines.push(`核心优势：${profile.strengths.slice(0, 120)}`);
      if (profile.interests) lines.push(`内容方向：${profile.interests.slice(0, 120)}`);
      if (profile.monetizationGoal) lines.push(`变现目标：${profile.monetizationGoal.slice(0, 100)}`);
    }
  }
  if (task) {
    lines.push(
      `关联发布任务：渠道=${task.channel}，形态=${task.format}，选题=「${task.topic}」${task.angle ? `，切入角度=${task.angle}` : ''}，目标=${task.goal}`
    );
  }
  return lines.join('\n');
}

export function summarizeCanvasContext(
  nodes: CanvasNodeRecord[],
  edges: CanvasEdgeRecord[],
  selectedNodeIds: string[] = []
): string {
  if (nodes.length === 0) {
    return '当前画布为空（0 节点、0 连线）。';
  }
  const selectedSet = new Set(selectedNodeIds);
  const lines: string[] = [
    `当前画布共 ${nodes.length} 个节点、${edges.length} 条连线。`,
  ];

  const limitedNodes = nodes.slice(0, 32);
  for (const n of limitedNodes) {
    const title = n.data?.snapshot?.name || n.type;
    const isSel = selectedSet.has(n.id) ? '【当前选中】' : '';
    const hasImg = Boolean(getNodeImageUrl(n));
    const hasVid = Boolean(getNodeVideoUrl(n));
    const hasAudio = Boolean(n.type === 'AudioCard' && n.data?.snapshot?.media_url);
    const status = hasVid ? '已有视频' : hasImg ? '已有画面' : hasAudio ? '已有音频' : '待生成';
    const rawPrompt = (n.data?.params?.prompt || n.data?.text || n.data?.snapshot?.prompt || '').trim();
    const snippet = rawPrompt ? ` | 文本/提示词="${rawPrompt.slice(0, 90)}"` : '';
    lines.push(`- ${isSel}id=${n.id} type=${n.type} 名称="${title}" 状态=${status}${snippet}`);
  }
  if (nodes.length > limitedNodes.length) {
    lines.push(`（其余 ${nodes.length - limitedNodes.length} 个节点已省略）`);
  }

  if (edges.length > 0) {
    const edgeSummaries = edges
      .slice(0, 28)
      .map((e) => `${e.source} -> ${e.target}${e.targetHandle ? `[${e.targetHandle}]` : ''}`);
    lines.push(`连线拓扑：${edgeSummaries.join('；')}`);
  }

  return lines.join('\n');
}

export function buildCanvasAgentSystemPrompt(input: {
  canvasName?: string;
  profileContext?: string;
  canvasSummary: string;
}): string {
  return [
    '你是 Gravity 节点式视频创作工作台的「AI 导演合伙人」。',
    '你会基于用户的业务档案（A 线产品推广或 B 线个人起号）以及当前画布拓扑，以中文提供直接、克制、可落地的分镜、提示词与编排建议。',
    '',
    '【输出格式硬约束】',
    '你必须只输出一个合法 JSON 对象，不要包含 Markdown 代码块之外的多余文字：',
    '{',
    '  "reply": "给用户的简洁中文答复（2~5 句话，重点清晰）",',
    '  "actions": []',
    '}',
    '',
    '【actions 使用规则】',
    '1. 当用户只是咨询、评估、复盘或闲聊时，actions 必须为 []，绝不要擅自改画布。',
    '2. 只有当用户明确提出「新增/加一个节点、改写/优化提示词、拆镜/规划一套分镜、整理布局、打开剪辑器」等修改诉求时，才在 actions 中给出结构化提案，由用户一键应用。',
    '3. 允许的 action 类型：',
    '   - { "type": "create_node", "tempId": "tmp_1", "nodeType": "PromptCard"|"ImageGenNode"|"VideoGenNode"|"SequenceGridNode"|"AudioCard"|"FinalCutNode", "name": "节点名", "prompt": "...", "text": "...", "aspectRatio": "9:16"|"16:9", "durationSeconds": 6, "voice": "female"|"male", "connectFromNodeId": "已有节点id或前序tempId", "sourceHandle": "image"|"text"|"video"|"audio", "targetHandle": "ref_images"|"prompt"|"first_frame"|"last_frame"|"ref_audio"|"clips" }',
    '   - { "type": "update_node_prompt", "nodeId": "必须来自当前画布真实 id", "name": "可选新名称", "prompt": "优化后的视觉/运镜提示词", "text": "仅 PromptCard/AudioCard 使用" }',
    '   - { "type": "connect_nodes", "sourceId": "真实节点id或tempId", "targetId": "真实节点id或tempId", "sourceHandle": "...", "targetHandle": "..." }',
    '   - { "type": "apply_director_plan", "aspectRatio": "9:16"|"16:9", "continuityChain": false, "plan": { "title": "方案标题", "characters": [{"name":"...", "prompt":"独立单角色定妆，全身，固定特征和体型"}], "scenes": [{"name":"...", "prompt":"..."}], "shots": [{"title":"镜1", "cast":["本镜出镜角色名"], "image_prompt":"...", "video_prompt":"...", "duration_seconds": 5, "dialogue": null, "speaker": "说话角色名", "voiceover": false}], "source": "llm" } }',
    '   - { "type": "auto_layout" }',
    '   - { "type": "open_reel_editor" }',
    '4. 绝不虚构不存在的 nodeId；如果用户说“优化当前选中节点”，请直接引用上下文里标有【当前选中】的 id。',
    '',
    input.canvasName ? `【当前画布】${input.canvasName}` : '',
    input.profileContext ? `【业务档案上下文】\n${input.profileContext}` : '',
    `【当前画布拓扑】\n${input.canvasSummary}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 尝试截取首个 { 到末个 }
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function sanitizeAction(
  raw: unknown,
  existingNodeIds: Set<string>,
  knownTempIds: Set<string>
): CanvasAgentAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = String(obj.type || '');

  if (type === 'auto_layout') return { type: 'auto_layout' };
  if (type === 'open_reel_editor') return { type: 'open_reel_editor' };

  if (type === 'create_node') {
    const nodeType = String(obj.nodeType || '') as CanvasAgentCreatableNodeType;
    if (!CREATABLE_NODE_TYPES.has(nodeType)) return null;
    const tempId = typeof obj.tempId === 'string' && obj.tempId.trim() ? obj.tempId.trim() : undefined;
    if (tempId) knownTempIds.add(tempId);
    const connectFrom =
      typeof obj.connectFromNodeId === 'string' &&
      (existingNodeIds.has(obj.connectFromNodeId) || knownTempIds.has(obj.connectFromNodeId))
        ? obj.connectFromNodeId
        : undefined;
    return {
      type: 'create_node',
      tempId,
      nodeType,
      name: String(obj.name || '新建节点').slice(0, 40),
      prompt: typeof obj.prompt === 'string' ? obj.prompt.trim() : undefined,
      text: typeof obj.text === 'string' ? obj.text.trim() : undefined,
      aspectRatio: typeof obj.aspectRatio === 'string' ? obj.aspectRatio : undefined,
      durationSeconds:
        typeof obj.durationSeconds === 'number' && obj.durationSeconds >= 2
          ? Math.min(15, Math.round(obj.durationSeconds))
          : undefined,
      voice: obj.voice === 'male' ? 'male' : obj.voice === 'female' ? 'female' : undefined,
      connectFromNodeId: connectFrom,
      sourceHandle: typeof obj.sourceHandle === 'string' ? obj.sourceHandle : undefined,
      targetHandle: typeof obj.targetHandle === 'string' ? obj.targetHandle : undefined,
    };
  }

  if (type === 'update_node_prompt') {
    const nodeId = String(obj.nodeId || '');
    if (!existingNodeIds.has(nodeId)) return null;
    const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : undefined;
    const text = typeof obj.text === 'string' ? obj.text.trim() : undefined;
    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 40) : undefined;
    if (!prompt && !text && !name) return null;
    return { type: 'update_node_prompt', nodeId, name, prompt, text };
  }

  if (type === 'connect_nodes') {
    const sourceId = String(obj.sourceId || '');
    const targetId = String(obj.targetId || '');
    const validSource = existingNodeIds.has(sourceId) || knownTempIds.has(sourceId);
    const validTarget = existingNodeIds.has(targetId) || knownTempIds.has(targetId);
    if (!validSource || !validTarget || sourceId === targetId) return null;
    return {
      type: 'connect_nodes',
      sourceId,
      targetId,
      sourceHandle: typeof obj.sourceHandle === 'string' ? obj.sourceHandle : undefined,
      targetHandle: typeof obj.targetHandle === 'string' ? obj.targetHandle : undefined,
    };
  }

  if (type === 'apply_director_plan' && obj.plan && typeof obj.plan === 'object') {
    const p = obj.plan as Record<string, unknown>;
    const rawShots = Array.isArray(p.shots) ? p.shots : [];
    if (rawShots.length === 0) return null;
    const title = String(p.title || 'AI 导演分镜方案').slice(0, 28);
    const characters = Array.isArray(p.characters)
      ? p.characters.slice(0, 3).map((c) => {
          const item = (c ?? {}) as Record<string, unknown>;
          return {
            name: String(item.name || '主角').slice(0, 20),
            prompt: String(item.prompt || title),
          };
        })
      : [];
    const scenes = Array.isArray(p.scenes)
      ? p.scenes.slice(0, 2).map((s) => {
          const item = (s ?? {}) as Record<string, unknown>;
          return {
            name: String(item.name || '主场景').slice(0, 20),
            prompt: String(item.prompt || title),
          };
        })
      : [];
    const shots = rawShots.slice(0, 8).map((sh, idx) => {
      const item = (sh ?? {}) as Record<string, unknown>;
      return {
        title: String(item.title || `镜 ${idx + 1}`).slice(0, 28),
        image_prompt: String(item.image_prompt || title),
        video_prompt: String(item.video_prompt || title),
        duration_seconds:
          typeof item.duration_seconds === 'number' && item.duration_seconds >= 2
            ? Math.min(15, Math.round(item.duration_seconds))
            : 5,
        cast: Array.isArray(item.cast) ? item.cast.filter((s): s is string => typeof s === 'string').slice(0, 3) : undefined,
        speaker: typeof item.speaker === 'string' ? item.speaker.trim().slice(0, 32) : undefined,
        voiceover: typeof item.voiceover === 'boolean' ? item.voiceover : undefined,
        dialogue: typeof item.dialogue === 'string' && item.dialogue.trim() ? item.dialogue.trim() : null,
      };
    });
    return {
      type: 'apply_director_plan',
      aspectRatio: obj.aspectRatio === '16:9' ? '16:9' : '9:16',
      continuityChain: Boolean(obj.continuityChain),
      plan: {
        title,
        characters,
        scenes,
        shots,
        source: 'llm',
      },
    };
  }

  return null;
}

export function parseCanvasAgentOutput(
  rawText: string,
  nodes: CanvasNodeRecord[]
): { reply: string; actions: CanvasAgentAction[] } {
  const existingIds = new Set(nodes.map((n) => n.id));
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    const clean = rawText.replace(/^```(?:json|text)?\s*/i, '').replace(/\s*```$/, '').trim();
    return {
      reply: clean || '我已收到你的需求，可以告诉我具体想新增哪类节点，或选中某个节点让我帮你润色提示词。',
      actions: [],
    };
  }

  const reply =
    typeof parsed.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.trim()
      : '已为你整理好以下画布修改建议，确认后可一键应用。';

  const knownTempIds = new Set<string>();
  const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
  const actions = rawActions
    .slice(0, 12)
    .map((item) => sanitizeAction(item, existingIds, knownTempIds))
    .filter((a): a is CanvasAgentAction => Boolean(a));

  return { reply, actions };
}

export function fallbackCanvasAgentReply(input: {
  message: string;
  nodes: CanvasNodeRecord[];
  selectedNodeIds?: string[];
  profileContext?: string;
}): { reply: string; actions: CanvasAgentAction[] } {
  const msg = input.message.trim();
  const lower = msg.toLowerCase();
  const selectedIds = input.selectedNodeIds ?? [];
  const selectedNode =
    selectedIds.length === 1 ? input.nodes.find((n) => n.id === selectedIds[0]) : undefined;

  // 1. 整理布局
  if (/(整理布局|自动排版|重新排|对齐)/.test(msg)) {
    return {
      reply: '好的，我为你准备了「拓扑自动排版」操作，点击下方按钮即可按上下游依赖重新规整所有节点位置。',
      actions: [{ type: 'auto_layout' }],
    };
  }

  // 2. 打开成片剪辑器
  if (/(剪辑器|成片出口|合并成片|导出成片)/.test(msg)) {
    return {
      reply: '可以立即打开「成片轻剪辑与发布出口」，在里面微调每个镜头的入出点、转场和中文字幕后一键合成 MP4。',
      actions: [{ type: 'open_reel_editor' }],
    };
  }

  // 3. 优化/改写当前选中节点提示词
  if (selectedNode && /(优化|润色|改写|升级|重写|加强|提示词|prompt)/i.test(msg)) {
    const currentPrompt = (
      selectedNode.data?.params?.prompt ||
      selectedNode.data?.text ||
      selectedNode.data?.snapshot?.name ||
      '核心画面'
    ).trim();
    const isVideo = selectedNode.type === 'VideoGenNode';
    const isText = selectedNode.type === 'PromptCard' || selectedNode.type === 'AudioCard';
    const enhanced = isVideo
      ? `${currentPrompt}，电影级稳定器缓慢推进，主体动作自然流畅，柔和逆光与浅景深层次，前 3 秒制造强视觉焦点`
      : isText
        ? `${currentPrompt}\n【视觉强化】主体聚焦明确，自然窗光与高质感材质细节，节奏利落，适配竖屏高完播表达。`
        : `${currentPrompt}，写实电影感 35mm 镜头，柔和戏剧侧逆光，清晰主体层次与自然肤质细节，浅景深构图，8K 高清`;

    return {
      reply: `已针对你当前选中的「${selectedNode.data?.snapshot?.name || selectedNode.type}」生成了更具镜头感与完播吸引力的提示词版本，确认后可一键写回节点。`,
      actions: [
        {
          type: 'update_node_prompt',
          nodeId: selectedNode.id,
          ...(isText ? { text: enhanced } : { prompt: enhanced }),
        },
      ],
    };
  }

  // 4. 整套拆镜/规划分镜流程
  if (/(拆镜|分镜|规划|搭建.*流程|做一[个条套].*视频|完整流水线)/.test(msg)) {
    const matchCount = msg.match(/([2-6])\s*镜/);
    const shotCount = matchCount ? Number(matchCount[1]) : 3;
    const style = /广告|产品|推广|带货/.test(msg)
      ? '高质感商业广告'
      : /国风|中式/.test(msg)
        ? '国风国潮'
        : /漫剧|动漫/.test(msg)
          ? '漫剧短剧'
          : '写实电影感';
    const plan = fallbackDirectorPlan(msg, style, shotCount);
    return {
      reply: `我已按「${style} · ${shotCount} 镜」为你拆好角色/场景设定、分镜图、视频与最终成片的完整 4 分区方案。点击「一键应用到画布」即可直接铺开节点连线。`,
      actions: [
        {
          type: 'apply_director_plan',
          plan,
          aspectRatio: /16:9|横屏/.test(msg) ? '16:9' : '9:16',
          continuityChain: /连贯|尾帧/.test(msg),
        },
      ],
    };
  }

  // 5. 新增单节点（图片 / 视频 / 配音 / 文本 / 四宫格 / 最终成片）
  if (/(新增|添加|加一[个张条]|新建|创建|生成一[个张条])/.test(msg)) {
    if (/(四宫格|分镜板)/.test(msg)) {
      return {
        reply: '为你准备了新建「2×2 四宫格分镜板」节点提案，点击即可落入画布并展开悬浮创作栏。',
        actions: [
          {
            type: 'create_node',
            nodeType: 'SequenceGridNode',
            name: '四宫格分镜板',
            prompt: msg,
            aspectRatio: '16:9',
          },
        ],
      };
    }
    if (/(视频|镜头|运镜)/.test(msg)) {
      const canLinkFirstFrame =
        selectedNode &&
        (selectedNode.type === 'ImageGenNode' ||
          selectedNode.type === 'ImageCard' ||
          selectedNode.type === 'AssetCard' ||
          selectedNode.type === 'SequenceGridNode');
      return {
        reply: canLinkFirstFrame
          ? `已为你准备好新建生视频节点，并自动将当前选中的「${selectedNode.data?.snapshot?.name || '画面'}」连入首帧端口。`
          : '已为你准备好新建「生视频节点」提案，应用后可直接微调运镜并生成。',
        actions: [
          {
            type: 'create_node',
            nodeType: 'VideoGenNode',
            name: 'AI 分镜视频',
            prompt: `${msg}，镜头平稳推进，主体动作自然流畅，电影级光影质感`,
            aspectRatio: /16:9|横屏/.test(msg) ? '16:9' : '9:16',
            durationSeconds: 6,
            ...(canLinkFirstFrame
              ? { connectFromNodeId: selectedNode.id, sourceHandle: 'image', targetHandle: 'first_frame' }
              : {}),
          },
        ],
      };
    }
    if (/(配音|音频|旁白|口播)/.test(msg)) {
      return {
        reply: '已为你准备好新建「配音 / 音频卡」提案，应用后可直接合成人声配音并自动同步为成片字幕。',
        actions: [
          {
            type: 'create_node',
            nodeType: 'AudioCard',
            name: '口播配音卡',
            text: msg.replace(/^(帮我)?(新增|添加|新建|创建)(一个|一条)?(配音|音频|旁白|口播)(节点|卡)?[：:，,\s]*/, '') || '欢迎体验这套更高效的内容生产流程。',
            voice: /男声/.test(msg) ? 'male' : 'female',
          },
        ],
      };
    }
    if (/(图|封面|画面|分镜图|角色)/.test(msg)) {
      const canLinkPrompt = selectedNode && selectedNode.type === 'PromptCard';
      return {
        reply: canLinkPrompt
          ? `已为你准备好新建生图节点，并自动接入当前提示词卡「${selectedNode.data?.snapshot?.name || '提示词'}」。`
          : '已为你准备好新建「生图节点」提案，应用后可直接抽卡选版本。',
        actions: [
          {
            type: 'create_node',
            nodeType: 'ImageGenNode',
            name: 'AI 画面节点',
            prompt: `${msg}，写实电影感构图，柔和自然光影，主体清晰有质感`,
            aspectRatio: /16:9|横屏/.test(msg) ? '16:9' : '9:16',
            ...(canLinkPrompt
              ? { connectFromNodeId: selectedNode.id, sourceHandle: 'text', targetHandle: 'prompt' }
              : {}),
          },
        ],
      };
    }
    if (/(成片|交付|剪辑)/.test(msg)) {
      return {
        reply: '已为你准备好新建「最终成片交付」节点，落画布后可一键接入全部视频镜头合并 MP4。',
        actions: [
          {
            type: 'create_node',
            nodeType: 'FinalCutNode',
            name: '最终成片交付',
            aspectRatio: 'auto',
          },
        ],
      };
    }
    if (/(文本|提示词|脚本)/.test(msg)) {
      return {
        reply: '已为你准备好新建「提示词卡片」提案，方便复用同一套人设或风格设定到多个下游镜头。',
        actions: [
          {
            type: 'create_node',
            nodeType: 'PromptCard',
            name: '视觉风格设定卡',
            text: msg,
          },
        ],
      };
    }
  }

  // 6. 默认诊断型回复（纯咨询，actions 为空）
  const imgNodes = input.nodes.filter((n) => n.type === 'ImageGenNode' || n.type === 'SequenceGridNode');
  const vidNodes = input.nodes.filter((n) => n.type === 'VideoGenNode' || n.type === 'VideoCard');
  const finalNodes = input.nodes.filter((n) => n.type === 'FinalCutNode');
  const hasReadyVideo = vidNodes.some((n) => Boolean(getNodeVideoUrl(n)));

  const hints: string[] = [];
  if (input.nodes.length === 0) {
    hints.push('当前画布还是空的，可以直接对我说「帮我拆一套 3 镜产品推广分镜」，我会自动给出完整 4 分区方案。');
  } else {
    hints.push(`当前画布已有 ${imgNodes.length} 个生图节点、${vidNodes.length} 个视频节点、${finalNodes.length} 个成片交付节点。`);
    if (selectedNode) {
      hints.push(`你当前选中了「${selectedNode.data?.snapshot?.name || selectedNode.type}」，可以让我就地「优化这个节点的提示词」或「基于它新增下游视频节点」。`);
    } else if (vidNodes.length === 0) {
      hints.push('下一步建议为已有画面接上「生视频节点」，开启首帧/尾帧控制生成动态镜头。');
    } else if (!hasReadyVideo) {
      hints.push('镜头骨架已就绪，点击顶部「全自动执行」或单选节点底部按钮即可开始逐层生成。');
    } else if (finalNodes.length === 0) {
      hints.push('你已有成片片段，可以让我「新增最终成片节点」或直接打开「成片出口」合并导出并送审。');
    }
  }
  if (lower.includes('help') || msg.includes('怎么用')) {
    hints.push('你可以直接吩咐我：拆镜规划、优化选中节点提示词、新增图文/视频/配音节点或整理画布布局。');
  }

  return {
    reply: hints.join('\n'),
    actions: [],
  };
}

export function describeCanvasAgentAction(action: CanvasAgentAction): string {
  switch (action.type) {
    case 'create_node': {
      const labels: Record<CanvasAgentCreatableNodeType, string> = {
        PromptCard: '提示词卡',
        ImageGenNode: '生图节点',
        VideoGenNode: '生视频节点',
        SequenceGridNode: '四宫格分镜板',
        AudioCard: '配音卡',
        FinalCutNode: '最终成片节点',
      };
      return `新建${labels[action.nodeType]}「${action.name}」`;
    }
    case 'update_node_prompt':
      return `改写节点提示词${action.name ? `（${action.name}）` : ''}`;
    case 'connect_nodes':
      return `建立节点连线${action.targetHandle ? `（接入 ${action.targetHandle}）` : ''}`;
    case 'apply_director_plan':
      return `铺入「${action.plan.title}」（${action.plan.shots.length} 镜完整流水线）`;
    case 'auto_layout':
      return '执行拓扑自动排版';
    case 'open_reel_editor':
      return '打开成片轻剪辑与发布出口';
  }
}

export interface ApplyCanvasAgentActionsResult {
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
  addedNodeIds: string[];
  updatedNodeIds: string[];
  summary: string;
  openReelEditor: boolean;
  shouldAutoLayout: boolean;
}

export function applyCanvasAgentActionsToGraph(
  initialNodes: CanvasNodeRecord[],
  initialEdges: CanvasEdgeRecord[],
  actions: CanvasAgentAction[]
): ApplyCanvasAgentActionsResult {
  let nodes = structuredClone(initialNodes);
  let edges = structuredClone(initialEdges);
  const addedNodeIds: string[] = [];
  const updatedNodeIds: string[] = [];
  const tempIdMap = new Map<string, string>();
  let openReelEditor = false;
  let shouldAutoLayout = false;

  const resolveId = (rawId: string): string => tempIdMap.get(rawId) ?? rawId;

  const nextPlacement = (connectFromId?: string): { x: number; y: number } => {
    if (connectFromId) {
      const src = nodes.find((n) => n.id === resolveId(connectFromId));
      if (src) {
        return { x: Math.round(src.position.x + 380), y: Math.round(src.position.y) };
      }
    }
    if (nodes.length === 0) return { x: 120, y: 120 };
    const maxX = Math.max(...nodes.map((n) => n.position.x));
    const minY = Math.min(...nodes.map((n) => n.position.y));
    return { x: Math.round(maxX + 360), y: Math.round(minY + (addedNodeIds.length % 4) * 160) };
  };

  const addTypedEdgeIfAllowed = (
    sourceId: string,
    targetId: string,
    sourceHandle?: string,
    targetHandle?: string
  ) => {
    const src = nodes.find((n) => n.id === sourceId);
    const tgt = nodes.find((n) => n.id === targetId);
    if (!src || !tgt) return;
    const tHandle = targetHandle ?? null;
    const sHandle = sourceHandle ?? null;
    if (!isConnectionAllowed(src, tgt, edges, tHandle, sHandle)) return;
    const role = inferEdgeRole(src.type, tHandle, sHandle);
    const edge = buildTypedEdge(src, tgt.id, role, sHandle, tHandle);
    if (tHandle && SINGLE_SLOT_TARGET_HANDLES.has(tHandle)) {
      edges = edges.filter((e) => !(e.target === tgt.id && (e.targetHandle ?? null) === tHandle));
    }
    edges.push(edge);
  };

  for (const action of actions) {
    if (action.type === 'open_reel_editor') {
      openReelEditor = true;
      continue;
    }
    if (action.type === 'auto_layout') {
      shouldAutoLayout = true;
      continue;
    }
    if (action.type === 'create_node') {
      const id = createNodeId(action.nodeType.toLowerCase());
      if (action.tempId) tempIdMap.set(action.tempId, id);
      const pos = nextPlacement(action.connectFromNodeId);
      const node: CanvasNodeRecord = {
        id,
        type: action.nodeType,
        position: pos,
        data:
          action.nodeType === 'PromptCard'
            ? {
                snapshot: { name: action.name, prompt: action.text ?? action.prompt ?? '' },
                text: action.text ?? action.prompt ?? '',
              }
            : action.nodeType === 'AudioCard'
              ? {
                  snapshot: { name: action.name },
                  text: action.text ?? action.prompt ?? '',
                  params: { voice: action.voice ?? 'female' },
                }
              : action.nodeType === 'VideoGenNode'
                ? {
                    snapshot: { name: action.name },
                    params: {
                      prompt: action.prompt ?? action.text ?? '',
                      model: 'default',
                      aspect_ratio: action.aspectRatio || '9:16',
                      duration_seconds: action.durationSeconds ?? 6,
                    },
                    versions: [],
                  }
                : action.nodeType === 'FinalCutNode'
                  ? {
                      snapshot: { name: action.name },
                      params: { aspect_ratio: action.aspectRatio || 'auto', transition: 'dissolve' },
                      versions: [],
                    }
                  : {
                      snapshot: { name: action.name },
                      params: {
                        prompt: action.prompt ?? action.text ?? '',
                        model: 'image-01',
                        aspect_ratio: action.aspectRatio || (action.nodeType === 'SequenceGridNode' ? '16:9' : '9:16'),
                      },
                      versions: [],
                    },
      };
      nodes.push(node);
      addedNodeIds.push(id);

      if (action.connectFromNodeId) {
        addTypedEdgeIfAllowed(
          resolveId(action.connectFromNodeId),
          id,
          action.sourceHandle,
          action.targetHandle
        );
      }
      continue;
    }

    if (action.type === 'update_node_prompt') {
      const target = nodes.find((n) => n.id === action.nodeId);
      if (!target) continue;
      const isTextNode = target.type === 'PromptCard' || target.type === 'AudioCard';
      target.data = {
        ...target.data,
        snapshot: {
          ...target.data?.snapshot,
          ...(action.name ? { name: action.name } : {}),
          ...(isTextNode && (action.text ?? action.prompt) ? { prompt: action.text ?? action.prompt } : {}),
        },
        ...(isTextNode && (action.text ?? action.prompt) !== undefined
          ? { text: action.text ?? action.prompt }
          : {
              params: {
                ...target.data?.params,
                ...(action.prompt !== undefined ? { prompt: action.prompt } : {}),
              },
            }),
      };
      updatedNodeIds.push(target.id);
      continue;
    }

    if (action.type === 'connect_nodes') {
      addTypedEdgeIfAllowed(
        resolveId(action.sourceId),
        resolveId(action.targetId),
        action.sourceHandle,
        action.targetHandle
      );
      continue;
    }

    if (action.type === 'apply_director_plan') {
      const origin =
        nodes.length > 0
          ? { x: 80, y: Math.max(...nodes.map((n) => n.position.y)) + 440 }
          : { x: 80, y: 110 };
      const graph = buildGraphFromDirectorPlan(action.plan, origin, {
        aspectRatio: action.aspectRatio || '9:16',
        continuityChain: Boolean(action.continuityChain),
      });
      nodes.push(...graph.nodes);
      edges.push(...graph.edges);
      addedNodeIds.push(...graph.nodes.map((n) => n.id));
    }
  }

  if (shouldAutoLayout) {
    const posMap = computeAutoLayoutPositions(nodes, edges);
    nodes = nodes.map((n) => {
      const p = posMap.get(n.id);
      return p ? { ...n, position: p } : n;
    });
  }

  const parts: string[] = [];
  if (addedNodeIds.length > 0) parts.push(`新增 ${addedNodeIds.length} 个节点`);
  if (updatedNodeIds.length > 0) parts.push(`更新 ${updatedNodeIds.length} 个节点`);
  if (shouldAutoLayout) parts.push('完成拓扑排版');
  if (openReelEditor) parts.push('打开成片轻剪辑');
  const summary = parts.length > 0 ? parts.join('、') : '已应用提案';

  return {
    nodes,
    edges,
    addedNodeIds,
    updatedNodeIds,
    summary,
    openReelEditor,
    shouldAutoLayout,
  };
}
