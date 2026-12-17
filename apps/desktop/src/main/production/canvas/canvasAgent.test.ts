import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasDetail, ProductProfile } from '@gravity/core';

const mockComplete = vi.fn();
const mockHasRealProvider = vi.fn();
const mockGetCanvasRepo = vi.fn();
const mockGetActiveProfile = vi.fn();
const mockGetPlanTask = vi.fn();

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/gravity-test-userdata' },
}));

vi.mock('../../llmProvider', () => ({
  currentProvider: () => ({ name: 'deepseek', complete: mockComplete }),
  hasRealProvider: () => mockHasRealProvider(),
}));

vi.mock('../../repo', () => ({
  getActiveProfileId: async () => 'profile_test',
  getActiveProfile: () => mockGetActiveProfile(),
  getPlanTask: (taskId: string) => mockGetPlanTask(taskId),
}));

vi.mock('./canvasRepo', () => ({
  getCanvasRepo: (id: string) => mockGetCanvasRepo(id),
}));

import {
  chatWithCanvasAgent,
  clearCanvasAgentHistory,
  getCanvasAgentHistory,
  markCanvasAgentMessageApplied,
} from './canvasAgent';

let tempDir = '';

const SAMPLE_CANVAS: CanvasDetail = {
  id: 'canvas_p2_test',
  profileId: 'profile_test',
  taskId: null,
  name: '产品推广测试画布',
  isTemplate: false,
  nodes: [
    {
      id: 'img_hero',
      type: 'ImageGenNode',
      position: { x: 100, y: 100 },
      data: {
        snapshot: { name: '产品主图' },
        params: { prompt: '极简桌面产品图', aspect_ratio: '9:16' },
        versions: [],
      },
    },
  ],
  edges: [],
  viewport: null,
  runState: null,
  finalAssetId: null,
  createdAt: 1,
  updatedAt: 1,
};

const SAMPLE_PROFILE: ProductProfile = {
  kind: 'product',
  id: 'profile_test',
  name: 'Gravity Studio',
  problem: '内容制作链路割裂',
  targetUsers: '中小内容团队',
  scenarios: '日更短视频生产',
  differentiation: 'AI 导演一键编排画布',
  pricing: '订阅制',
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'gravity-canvas-agent-'));
  mockComplete.mockReset();
  mockHasRealProvider.mockReset();
  mockGetCanvasRepo.mockResolvedValue(SAMPLE_CANVAS);
  mockGetActiveProfile.mockResolvedValue(SAMPLE_PROFILE);
  mockGetPlanTask.mockResolvedValue(null);
});

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
  }
});

describe('main/production/canvas/canvasAgent', () => {
  it('调用 DeepSeek 解析结构化动作提案并持久化多轮对话与已应用状态', async () => {
    mockHasRealProvider.mockReturnValue(true);
    mockComplete.mockResolvedValue({
      content: JSON.stringify({
        reply: '已结合 Gravity Studio 卖点为你升级「产品主图」提示词。',
        actions: [
          {
            type: 'update_node_prompt',
            nodeId: 'img_hero',
            prompt: '高端商业摄影，Gravity Studio 工作台特写，柔和轮廓光，8K',
          },
        ],
      }),
    });

    const res = await chatWithCanvasAgent(
      {
        canvasId: 'canvas_p2_test',
        message: '帮我优化产品主图提示词',
        selectedNodeIds: ['img_hero'],
      },
      { storageDir: tempDir }
    );

    expect(mockComplete).toHaveBeenCalledOnce();
    const sysMsg = mockComplete.mock.calls[0][0].messages[0].content as string;
    expect(sysMsg).toContain('Gravity Studio');
    expect(sysMsg).toContain('【当前选中】id=img_hero');

    expect(res.assistantMessage.source).toBe('llm');
    expect(res.assistantMessage.actions).toHaveLength(1);
    expect(res.history).toHaveLength(2);

    const reloaded = await getCanvasAgentHistory('canvas_p2_test', { storageDir: tempDir });
    expect(reloaded).toHaveLength(2);

    const marked = await markCanvasAgentMessageApplied(
      'canvas_p2_test',
      res.assistantMessage.id,
      '更新 1 个节点',
      { storageDir: tempDir }
    );
    expect(marked[1].applied).toBe(true);
    expect(marked[1].appliedSummary).toBe('更新 1 个节点');

    await clearCanvasAgentHistory('canvas_p2_test', { storageDir: tempDir });
    expect(await getCanvasAgentHistory('canvas_p2_test', { storageDir: tempDir })).toEqual([]);
  });

  it('无真实模型或请求报错时平滑降级为画布感知本地提案', async () => {
    mockHasRealProvider.mockReturnValue(false);

    const res = await chatWithCanvasAgent(
      {
        canvasId: 'canvas_p2_test',
        message: '帮我优化选中节点的提示词',
        selectedNodeIds: ['img_hero'],
      },
      { storageDir: tempDir }
    );

    expect(mockComplete).not.toHaveBeenCalled();
    expect(res.assistantMessage.source).toBe('fallback');
    expect(res.assistantMessage.actions?.[0]).toMatchObject({
      type: 'update_node_prompt',
      nodeId: 'img_hero',
    });
  });
});
