// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ReactFlowProvider } from '@xyflow/react';
import type { Asset } from '@gravity/core';
import { CanvasLeftRail } from './CanvasLeftRail';
import { CanvasMediaToolsModal } from './CanvasMediaToolsModal';
import { CanvasStudioDock } from './CanvasStudioDock';
import { canvasStore, type FlowCanvasNode } from './canvasStore';
import { FinalCutNode, ImageGenNode, PromptNode, VideoGenNode } from './nodes/CanvasNodes';

vi.mock('@xyflow/react', async () => {
  const actual = await vi.importActual<typeof import('@xyflow/react')>('@xyflow/react');
  return {
    ...actual,
    Handle: () => null,
    NodeResizer: () => null,
    NodeToolbar: ({
      isVisible,
      children,
    }: {
      isVisible?: boolean;
      children: React.ReactNode;
    }) => (isVisible ? <div data-testid="node-toolbar">{children}</div> : null),
  };
});

const MOCK_ASSETS: Asset[] = [
  {
    id: 'asset-img-1',
    kind: 'real',
    type: 'image',
    title: '产品棚拍主图',
    filePath: '/tmp/product-hero.png',
    tags: ['产品'],
    createdAt: new Date('2026-12-01T10:00:00Z').getTime(),
  },
  {
    id: 'asset-vid-1',
    kind: 'generated',
    type: 'video',
    title: '爆款开箱成片',
    filePath: '/tmp/unbox.mp4',
    tags: ['视频'],
    createdAt: new Date('2026-12-02T10:00:00Z').getTime(),
  },
];

beforeEach(() => {
  canvasStore.reset();
  const mockPage = vi.fn().mockResolvedValue({
    assets: MOCK_ASSETS,
    total: MOCK_ASSETS.length,
    nextCursor: null,
  });

  Object.defineProperty(window, 'gravity', {
    configurable: true,
    writable: true,
    value: {
      assets: {
        page: mockPage,
      },
      canvas: {
        update: vi.fn().mockResolvedValue({}),
        runNode: vi.fn().mockResolvedValue({ ok: true }),
        runFromNode: vi.fn().mockResolvedValue({ affectedNodeIds: ['n1'], runState: {} }),
        openMedia: vi.fn().mockResolvedValue({ ok: true }),
        exportFile: vi.fn().mockResolvedValue({ canceled: false }),
        exportReel: vi.fn().mockResolvedValue({ clipCount: 1, durationSeconds: 5 }),
        deliverToReview: vi.fn().mockResolvedValue({ contentId: 'c1' }),
        pickLocalMedia: vi.fn().mockResolvedValue([]),
        agentHistory: vi.fn().mockResolvedValue([]),
        agentChat: vi.fn().mockResolvedValue({
          assistantMessage: {
            id: 'cmsg_asst_1',
            role: 'assistant',
            content: '已为你润色镜头 1 提示词，确认后可一键写回。',
            createdAt: Date.now(),
            source: 'llm',
            actions: [
              {
                type: 'update_node_prompt',
                nodeId: 'img-1',
                prompt: '写实电影感 35mm 镜头，温暖逆光主视觉',
              },
            ],
            applied: false,
          },
          history: [
            { id: 'cmsg_user_1', role: 'user', content: '帮我润色提示词', createdAt: Date.now() },
            {
              id: 'cmsg_asst_1',
              role: 'assistant',
              content: '已为你润色镜头 1 提示词，确认后可一键写回。',
              createdAt: Date.now(),
              source: 'llm',
              actions: [
                {
                  type: 'update_node_prompt',
                  nodeId: 'img-1',
                  prompt: '写实电影感 35mm 镜头，温暖逆光主视觉',
                },
              ],
              applied: false,
            },
          ],
        }),
        agentClear: vi.fn().mockResolvedValue({ ok: true }),
        agentMarkApplied: vi.fn().mockResolvedValue([
          { id: 'cmsg_user_1', role: 'user', content: '帮我润色提示词', createdAt: Date.now() },
          {
            id: 'cmsg_asst_1',
            role: 'assistant',
            content: '已为你润色镜头 1 提示词，确认后可一键写回。',
            createdAt: Date.now(),
            source: 'llm',
            actions: [
              {
                type: 'update_node_prompt',
                nodeId: 'img-1',
                prompt: '写实电影感 35mm 镜头，温暖逆光主视觉',
              },
            ],
            applied: true,
            appliedSummary: '更新 1 个节点',
          },
        ]),
        clipFilmstrip: vi.fn().mockResolvedValue({ frames: [], duration: 5 }),
        createTitleCard: vi.fn().mockResolvedValue({
          filePath: '/tmp/title_card.mp4',
          posterPath: '/tmp/title_card.mp4.png',
          durationSeconds: 3,
          aspectRatio: '9:16',
          assetId: 'asset-tc-1',
        }),
        trimVideo: vi.fn().mockResolvedValue({
          filePath: '/tmp/trimmed.mp4',
          posterPath: '/tmp/trimmed.mp4.jpg',
          durationSeconds: 2.5,
          assetId: 'asset-trim-1',
        }),
        cropVideo: vi.fn().mockResolvedValue({
          filePath: '/tmp/cropped.mp4',
          posterPath: '/tmp/cropped.mp4.jpg',
          durationSeconds: 5,
          aspectRatio: '1:1',
          assetId: 'asset-crop-1',
        }),
        extractAudio: vi.fn().mockResolvedValue({
          filePath: '/tmp/extracted.mp3',
          durationSeconds: 5,
        }),
      },
    },
  });
});

afterEach(() => {
  cleanup();
  canvasStore.reset();
});

function hydrateSampleNodes(nodes: FlowCanvasNode[]) {
  canvasStore.hydrate({
    id: 'canvas-1',
    profileId: 'prof-1',
    taskId: null,
    name: '测试画布',
    isTemplate: false,
    nodes: nodes as unknown as import('@gravity/core').CanvasNodeRecord[],
    edges: [],
    viewport: null,
    runState: null,
    finalAssetId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
}

describe('Gravity LibTV 风格三栏工作台与悬浮创作栏', () => {
  it('左栏提供 6 个主入口，添加节点与素材广场可正常创建预填节点', async () => {
    const onAddNode = vi.fn();
    const onOpenReelEditor = vi.fn();

    render(
      <CanvasLeftRail
        onFocusNode={vi.fn()}
        onAddNode={onAddNode}
        onImportLocalMedia={vi.fn()}
        onAutoLayout={vi.fn()}
        onOpenDirector={vi.fn()}
        onOpenReelEditor={onOpenReelEditor}
        onRunAll={vi.fn()}
        onSaveTemplate={vi.fn()}
        onDeliverReview={vi.fn()}
      />
    );

    for (const label of ['节点列表', '素材广场', '资产库', '添加节点', '全部功能', '剪辑器']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }

    // 打开「添加节点」并添加图片节点
    fireEvent.click(screen.getByRole('button', { name: '添加节点' }));
    fireEvent.click(screen.getByText('图片'));
    expect(onAddNode).toHaveBeenCalledWith(
      'ImageGenNode',
      '生图节点',
      expect.objectContaining({ params: expect.objectContaining({ model: 'image-01' }) })
    );

    // 打开「素材广场」切换至「节奏」标签并直接套用生成视频节点
    fireEvent.click(screen.getByRole('button', { name: '素材广场' }));
    expect(screen.getByRole('button', { name: '资产库素材' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '节奏' }));
    const applyButtons = screen.getAllByRole('button', { name: '直接套用生成' });
    fireEvent.click(applyButtons[0]);
    expect(onAddNode).toHaveBeenCalledWith(
      'VideoGenNode',
      expect.stringContaining('视频 ·'),
      expect.objectContaining({ params: expect.objectContaining({ model: 'default' }) })
    );

    // 打开「资产库」加载真实 window.gravity.assets.page 数据并支持点击上画布
    fireEvent.click(screen.getByRole('button', { name: '资产库' }));
    await waitFor(() => {
      expect(screen.getByText('产品棚拍主图')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('产品棚拍主图'));
    expect(onAddNode).toHaveBeenCalledWith(
      'ImageCard',
      '产品棚拍主图',
      expect.objectContaining({ ref_id: 'asset-img-1' })
    );

    // 点击「剪辑器」直达外部成片轻剪辑弹窗
    fireEvent.click(screen.getByRole('button', { name: '剪辑器' }));
    expect(onOpenReelEditor).toHaveBeenCalledOnce();
  });

  it('右侧停靠栏默认展示多轮 AI 导演对话，支持提案一键应用与撤销，也可切至一键分镜规划与属性检视', async () => {
    hydrateSampleNodes([
      {
        id: 'img-1',
        type: 'ImageGenNode',
        position: { x: 100, y: 100 },
        selected: true,
        data: {
          snapshot: { name: '镜头1分镜图', media_url: '/tmp/v1.png' },
          params: { prompt: '原始提示词', aspect_ratio: '9:16' },
          versions: [
            { id: 'ver-1', url: '/tmp/v1.png', created_at: '2026-12-01' },
            { id: 'ver-2', url: '/tmp/v2.png', created_at: '2026-12-02' },
          ],
          active_version_id: 'ver-1',
        },
      },
    ]);

    const onChangeTab = vi.fn();
    const { rerender } = render(
      <CanvasStudioDock
        open
        activeTab="director"
        onChangeTab={onChangeTab}
        onClose={vi.fn()}
        onFocusNode={vi.fn()}
        onAppliedPlan={vi.fn()}
        onRunAll={vi.fn()}
        onOpenReelEditor={vi.fn()}
        onAutoLayout={vi.fn()}
        onSaveTemplate={vi.fn()}
        onQuickAdd={vi.fn()}
      />
    );

    // 默认多轮对话模式：感知选中节点、发消息、一键应用提案并支持撤销
    await waitFor(() => {
      expect(screen.getByText(/上下文聚焦：镜头1分镜图/)).toBeInTheDocument();
    });
    const chatBox = screen.getByLabelText('向 AI 导演发消息');
    fireEvent.change(chatBox, { target: { value: '帮我润色提示词' } });
    fireEvent.click(screen.getByRole('button', { name: '发送导演指令' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '一键应用到画布' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '一键应用到画布' }));

    await waitFor(() => {
      expect(canvasStore.getState().nodes[0].data.params?.prompt).toBe(
        '写实电影感 35mm 镜头，温暖逆光主视觉'
      );
    });
    canvasStore.undo();
    expect(canvasStore.getState().nodes[0].data.params?.prompt).toBe('原始提示词');

    // 切换至「一键分镜规划」模式
    fireEvent.click(screen.getByRole('button', { name: '一键分镜规划' }));
    expect(screen.getByText('创意简报 / 剧情描述')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /属性检视/ }));
    expect(onChangeTab).toHaveBeenCalledWith('inspector');

    rerender(
      <CanvasStudioDock
        open
        activeTab="inspector"
        onChangeTab={onChangeTab}
        onClose={vi.fn()}
        onFocusNode={vi.fn()}
        onAppliedPlan={vi.fn()}
        onRunAll={vi.fn()}
        onOpenReelEditor={vi.fn()}
        onAutoLayout={vi.fn()}
        onSaveTemplate={vi.fn()}
        onQuickAdd={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('镜头1分镜图')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'V2' }));
    expect(canvasStore.getState().nodes[0].data.active_version_id).toBe('ver-2');
  });

  it('成片检视播放当前版本，不能把 MP4 当作图片封面', () => {
    hydrateSampleNodes([{
      id: 'final-1', type: 'FinalCutNode', position: { x: 0, y: 0 },
      data: {
        snapshot: { name: '成片', media_url: '/tmp/old.mp4' },
        versions: [{ id: 'v2', url: '/tmp/current.mp4', created_at: '2026-01-01' }],
        active_version_id: 'v2',
      },
    }]);
    canvasStore.selectOnlyNode('final-1');
    render(<CanvasStudioDock open activeTab="inspector" onChangeTab={vi.fn()} onClose={vi.fn()}
      onFocusNode={vi.fn()} onAppliedPlan={vi.fn()} onRunAll={vi.fn()} onOpenReelEditor={vi.fn()}
      onAutoLayout={vi.fn()} onSaveTemplate={vi.fn()} onQuickAdd={vi.fn()} />);
    const video = screen.getByLabelText('节点视频预览');
    expect(video.getAttribute('src')).toContain('current.mp4');
    expect(video).not.toHaveAttribute('poster');
    fireEvent.click(screen.getByRole('button', { name: '放大预览' }));
    expect(canvasStore.getState().lightbox?.nodeId).toBe('final-1');
  });

  it('单选生图节点与生视频节点展开底部悬浮创作栏，预设词点击后写入节点 prompt', () => {
    const imgNode: FlowCanvasNode = {
      id: 'img-1',
      type: 'ImageGenNode',
      position: { x: 0, y: 0 },
      selected: true,
      data: {
        snapshot: { name: '主视觉图' },
        params: { prompt: '', model: 'image-01', aspect_ratio: '9:16' },
        versions: [],
      },
    };
    const vidNode: FlowCanvasNode = {
      id: 'vid-1',
      type: 'VideoGenNode',
      position: { x: 400, y: 0 },
      selected: false,
      data: {
        snapshot: { name: '分镜视频 1' },
        params: { prompt: '', model: 'MiniMax-H3', duration_seconds: 6, aspect_ratio: '9:16' },
        versions: [],
      },
    };
    hydrateSampleNodes([imgNode, vidNode]);

    render(
      <ReactFlowProvider>
        <ImageGenNode
          id="img-1"
          type="ImageGenNode"
          data={imgNode.data}
          selected
          dragging={false}
          draggable
          selectable
          deletable
          zIndex={1}
          isConnectable
          positionAbsoluteX={0}
          positionAbsoluteY={0}
        />
      </ReactFlowProvider>
    );

    expect(screen.getByLabelText('生图悬浮创作栏')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '风格' }));
    fireEvent.click(screen.getByText('写实电影感'));
    expect(canvasStore.getState().nodes[0].data.params?.prompt).toContain('写实电影感');

    cleanup();
    canvasStore.selectOnlyNode('vid-1');

    render(
      <ReactFlowProvider>
        <VideoGenNode
          id="vid-1"
          type="VideoGenNode"
          data={vidNode.data}
          selected
          dragging={false}
          draggable
          selectable
          deletable
          zIndex={1}
          isConnectable
          positionAbsoluteX={400}
          positionAbsoluteY={0}
        />
      </ReactFlowProvider>
    );

    expect(screen.getByLabelText('生视频悬浮创作栏')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '节奏' }));
    fireEvent.click(screen.getByText('3 秒黄金钩子快推'));
    expect(canvasStore.getState().nodes[1].data.params?.prompt).toContain('前 3 秒');
  });

  it('提示词节点可一键衍生连线下游生图节点，最终成片节点可一键接入全部视频镜头', () => {
    const promptNode: FlowCanvasNode = {
      id: 'prompt-1',
      type: 'PromptCard',
      position: { x: 0, y: 0 },
      selected: true,
      data: { snapshot: { name: '核心卖点' }, text: '极简桌面高效办公演示' },
    };
    const vidNode: FlowCanvasNode = {
      id: 'vid-1',
      type: 'VideoGenNode',
      position: { x: 300, y: 0 },
      selected: false,
      data: { snapshot: { name: '镜头1', media_url: '/tmp/shot1.mp4' }, versions: [] },
    };
    const finalNode: FlowCanvasNode = {
      id: 'final-1',
      type: 'FinalCutNode',
      position: { x: 700, y: 0 },
      selected: false,
      data: { snapshot: { name: '最终成片' }, params: { transition: 'dissolve' }, versions: [] },
    };
    hydrateSampleNodes([promptNode, vidNode, finalNode]);

    render(
      <ReactFlowProvider>
        <PromptNode
          id="prompt-1"
          type="PromptCard"
          data={promptNode.data}
          selected
          dragging={false}
          draggable
          selectable
          deletable
          zIndex={1}
          isConnectable
          positionAbsoluteX={0}
          positionAbsoluteY={0}
        />
      </ReactFlowProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: '以此生图' }));
    expect(canvasStore.getState().nodes.some((n) => n.type === 'ImageGenNode')).toBe(true);
    expect(canvasStore.getState().edges.some((e) => e.source === 'prompt-1' && e.targetHandle === 'prompt')).toBe(true);

    cleanup();
    canvasStore.selectOnlyNode('final-1');

    render(
      <ReactFlowProvider>
        <FinalCutNode
          id="final-1"
          type="FinalCutNode"
          data={finalNode.data}
          selected
          dragging={false}
          draggable
          selectable
          deletable
          zIndex={1}
          isConnectable
          positionAbsoluteX={700}
          positionAbsoluteY={0}
        />
      </ReactFlowProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: '一键接入全部视频' }));
    expect(
      canvasStore.getState().edges.some((e) => e.source === 'vid-1' && e.target === 'final-1' && e.targetHandle === 'clips')
    ).toBe(true);
  });

  it('本地 FFmpeg 工具箱弹窗可渲染片头标题卡并提取独立音轨为画布节点', async () => {
    hydrateSampleNodes([
      {
        id: 'vid-src',
        type: 'VideoCard',
        position: { x: 100, y: 100 },
        data: { snapshot: { name: '原视频镜头', media_url: '/tmp/src.mp4', duration: 5 } },
      },
    ]);
    canvasStore.openMediaTool('title-card');

    render(<CanvasMediaToolsModal />);
    expect(screen.getByRole('dialog', { name: '本地 FFmpeg 专业工具箱' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '生成标题卡并加入画布' }));
    await waitFor(() => {
      expect(
        canvasStore.getState().nodes.some((n) => n.type === 'VideoCard' && n.data.snapshot?.media_url === '/tmp/title_card.mp4')
      ).toBe(true);
    });

    canvasStore.openMediaTool('extract-audio', 'vid-src');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '提取独立音轨并加入画布' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '提取独立音轨并加入画布' }));
    await waitFor(() => {
      expect(
        canvasStore.getState().nodes.some((n) => n.type === 'AudioCard' && n.data.snapshot?.media_url === '/tmp/extracted.mp3')
      ).toBe(true);
    });
  });
});
