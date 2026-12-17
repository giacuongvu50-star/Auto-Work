import { describe, expect, it } from 'vitest';
import type { PersonalProfile, PlanTask, ProductProfile } from '../types';
import {
  applyCanvasAgentActionsToGraph,
  buildProfileContextSummary,
  fallbackCanvasAgentReply,
  parseCanvasAgentOutput,
  summarizeCanvasContext,
} from './agent';
import type { CanvasEdgeRecord, CanvasNodeRecord } from './types';

const SAMPLE_NODES: CanvasNodeRecord[] = [
  {
    id: 'prompt_1',
    type: 'PromptCard',
    position: { x: 80, y: 120 },
    data: { snapshot: { name: '开场设定' }, text: '极简桌面办公场景' },
  },
  {
    id: 'img_1',
    type: 'ImageGenNode',
    position: { x: 420, y: 120 },
    data: {
      snapshot: { name: '镜1画面', media_url: '/tmp/shot1.png' },
      params: { prompt: '清晨桌面', aspect_ratio: '9:16' },
      versions: [],
    },
  },
];

const SAMPLE_EDGES: CanvasEdgeRecord[] = [
  {
    id: 'e_1',
    source: 'prompt_1',
    target: 'img_1',
    sourceHandle: 'text',
    targetHandle: 'prompt',
  },
];

describe('packages/core canvas agent', () => {
  it('buildProfileContextSummary 支持 A 线产品与 B 线个人档案及关联任务', () => {
    const product: ProductProfile = {
      kind: 'product',
      id: 'p1',
      name: 'Gravity AI',
      problem: '运营排期耗时',
      targetUsers: '独立开发者',
      scenarios: '多渠道短视频发布',
      differentiation: '节点画布直连审核队列',
      pricing: 'SaaS 订阅',
      createdAt: 1,
      updatedAt: 1,
    };
    const task: PlanTask = {
      id: 't1',
      planId: 'pl1',
      date: '2026-12-07',
      channel: 'douyin',
      format: 'video_script',
      topic: '30 秒产品演示',
      angle: '痛点对比',
      goal: '引导试用',
      status: 'todo',
    };
    const summaryA = buildProfileContextSummary(product, task);
    expect(summaryA).toContain('A 线产品推广');
    expect(summaryA).toContain('Gravity AI');
    expect(summaryA).toContain('30 秒产品演示');

    const personal: PersonalProfile = {
      kind: 'personal',
      id: 'p2',
      name: '阿明剪辑',
      background: '前广告导演',
      strengths: '分镜节奏',
      interests: 'AI 影视',
      timeBudgetHoursPerWeek: 10,
      resources: 'Mac Studio',
      monetizationGoal: '涨粉接商单',
      createdAt: 1,
      updatedAt: 1,
    };
    const summaryB = buildProfileContextSummary(personal);
    expect(summaryB).toContain('B 线个人起号');
    expect(summaryB).toContain('阿明剪辑');
  });

  it('summarizeCanvasContext 标记选中节点与连线拓扑', () => {
    const text = summarizeCanvasContext(SAMPLE_NODES, SAMPLE_EDGES, ['img_1']);
    expect(text).toContain('【当前选中】id=img_1');
    expect(text).toContain('prompt_1 -> img_1[prompt]');
  });

  it('parseCanvasAgentOutput 过滤虚构 nodeId 并保留合法 tempId 连线提案', () => {
    const raw = `\`\`\`json
    {
      "reply": "已为你优化镜1并串联生视频节点",
      "actions": [
        { "type": "update_node_prompt", "nodeId": "img_1", "prompt": "35mm 电影光影桌面" },
        { "type": "update_node_prompt", "nodeId": "non_existent", "prompt": "应被过滤" },
        { "type": "create_node", "tempId": "tmp_vid", "nodeType": "VideoGenNode", "name": "镜1视频", "prompt": "缓慢推进", "connectFromNodeId": "img_1", "sourceHandle": "image", "targetHandle": "first_frame" }
      ]
    }
    \`\`\``;
    const parsed = parseCanvasAgentOutput(raw, SAMPLE_NODES);
    expect(parsed.reply).toContain('串联生视频节点');
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]).toMatchObject({ type: 'update_node_prompt', nodeId: 'img_1' });
    expect(parsed.actions[1]).toMatchObject({ type: 'create_node', nodeType: 'VideoGenNode', connectFromNodeId: 'img_1' });

    const applied = applyCanvasAgentActionsToGraph(SAMPLE_NODES, SAMPLE_EDGES, parsed.actions);
    expect(applied.updatedNodeIds).toEqual(['img_1']);
    expect(applied.addedNodeIds).toHaveLength(1);
    const updatedImg = applied.nodes.find((n) => n.id === 'img_1');
    expect(updatedImg?.data.params?.prompt).toBe('35mm 电影光影桌面');
    const newVidId = applied.addedNodeIds[0];
    expect(
      applied.edges.some((e) => e.source === 'img_1' && e.target === newVidId && e.targetHandle === 'first_frame')
    ).toBe(true);
  });

  it('fallbackCanvasAgentReply 在离线环境下能区分咨询、优化提示词和完整拆镜', () => {
    const diag = fallbackCanvasAgentReply({
      message: '帮我看看现在画布还缺什么',
      nodes: SAMPLE_NODES,
    });
    expect(diag.actions).toEqual([]);
    expect(diag.reply).toContain('生视频节点');

    const rewrite = fallbackCanvasAgentReply({
      message: '帮我优化这个节点的提示词',
      nodes: SAMPLE_NODES,
      selectedNodeIds: ['img_1'],
    });
    expect(rewrite.actions).toHaveLength(1);
    expect(rewrite.actions[0]).toMatchObject({ type: 'update_node_prompt', nodeId: 'img_1' });

    const planRes = fallbackCanvasAgentReply({
      message: '帮我拆一套 3 镜商业产品推广分镜',
      nodes: [],
    });
    expect(planRes.actions).toHaveLength(1);
    expect(planRes.actions[0].type).toBe('apply_director_plan');
  });
});
