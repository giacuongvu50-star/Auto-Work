// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CanvasPage from './CanvasPage';

const sampleCanvases = [
  {
    id: 'canvas-1',
    name: '山海咖啡冷萃种草',
    taskId: null,
    isTemplate: false,
    nodeCount: 6,
    edgeCount: 5,
    coverUrl: null,
    finalAssetId: 'asset-final-1',
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-12T08:00:00.000Z',
  },
  {
    id: 'canvas-2',
    name: '深夜职场反转草稿',
    taskId: null,
    isTemplate: false,
    nodeCount: 4,
    edgeCount: 3,
    coverUrl: null,
    finalAssetId: null,
    createdAt: '2026-12-11T08:00:00.000Z',
    updatedAt: '2026-12-13T08:00:00.000Z',
  },
];

const sampleTemplates = [
  {
    id: 'tpl-1',
    name: '品牌三镜快剪模板',
    taskId: null,
    isTemplate: true,
    nodeCount: 5,
    edgeCount: 4,
    coverUrl: null,
    finalAssetId: null,
    createdAt: '2026-12-09T08:00:00.000Z',
    updatedAt: '2026-12-09T08:00:00.000Z',
  },
];

let listMock: ReturnType<typeof vi.fn>;
let removeMock: ReturnType<typeof vi.fn>;
let updateMock: ReturnType<typeof vi.fn>;
let duplicateMock: ReturnType<typeof vi.fn>;
let createMock: ReturnType<typeof vi.fn>;
let pickJsonFileMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  const canvasesState = sampleCanvases.map((c) => ({ ...c }));
  const templatesState = sampleTemplates.map((t) => ({ ...t }));
  listMock = vi.fn(async (opts?: { templatesOnly?: boolean }) =>
    opts?.templatesOnly ? templatesState.map((t) => ({ ...t })) : canvasesState.map((c) => ({ ...c }))
  );
  removeMock = vi.fn(async () => ({ ok: true }));
  updateMock = vi.fn(async (id: string, patch: { name?: string }) => {
    for (const item of [...canvasesState, ...templatesState]) {
      if (item.id === id && patch.name) item.name = patch.name;
    }
    return { id, ...patch };
  });
  duplicateMock = vi.fn(async () => ({ id: 'canvas-copy' }));
  createMock = vi.fn(async (input: { name?: string }) => ({ id: 'canvas-imported', name: input.name || '导入画布' }));
  pickJsonFileMock = vi.fn(async () => null);
  Object.defineProperty(window, 'gravity', {
    configurable: true,
    value: {
      canvas: {
        list: listMock,
        remove: removeMock,
        update: updateMock,
        duplicate: duplicateMock,
        create: createMock,
        fromTemplate: vi.fn(),
        dispatchAndRun: vi.fn(),
        pickJsonFile: pickJsonFileMock,
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('删除画布前必须经用户确认，取消不删除、确认才删除', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<CanvasPage />);
  const delBtn = await screen.findByRole('button', { name: '删除画布 山海咖啡冷萃种草' });

  fireEvent.click(delBtn);
  await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
  expect(removeMock).not.toHaveBeenCalled();

  fireEvent.click(delBtn);
  await waitFor(() => expect(removeMock).toHaveBeenCalledWith('canvas-1'));
});

it('支持按名称搜索与按状态筛选画布，并支持重置筛选', async () => {
  render(<CanvasPage />);
  await screen.findByText('山海咖啡冷萃种草');
  expect(screen.getByText('深夜职场反转草稿')).toBeInTheDocument();

  const search = screen.getByLabelText('搜索画布');
  fireEvent.change(search, { target: { value: '咖啡' } });
  expect(screen.getByText('山海咖啡冷萃种草')).toBeInTheDocument();
  expect(screen.queryByText('深夜职场反转草稿')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '草稿' }));
  expect(screen.getByText('没有找到符合当前筛选条件的画布。')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '重置筛选' }));
  expect(screen.getByText('山海咖啡冷萃种草')).toBeInTheDocument();
  expect(screen.getByText('深夜职场反转草稿')).toBeInTheDocument();
});

it('支持画布与自定义模板的内联重命名，以及自定义模板的确认删除', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<CanvasPage />);

  const renameCanvasBtn = await screen.findByRole('button', { name: '重命名画布 深夜职场反转草稿' });
  fireEvent.click(renameCanvasBtn);
  const canvasInput = screen.getByLabelText('画布新名称');
  fireEvent.change(canvasInput, { target: { value: '深夜职场终版' } });
  fireEvent.keyDown(canvasInput, { key: 'Enter' });
  await waitFor(() => expect(updateMock).toHaveBeenCalledWith('canvas-2', { name: '深夜职场终版' }));

  const renameTplBtn = screen.getByRole('button', { name: '重命名模板 品牌三镜快剪模板' });
  fireEvent.click(renameTplBtn);
  const tplInput = screen.getByLabelText('模板新名称');
  fireEvent.change(tplInput, { target: { value: '品牌爆款三镜模板' } });
  fireEvent.click(screen.getByRole('button', { name: '保存模板名称' }));
  await waitFor(() => expect(updateMock).toHaveBeenCalledWith('tpl-1', { name: '品牌爆款三镜模板' }));

  const delTplBtn = screen.getByRole('button', { name: '删除模板 品牌爆款三镜模板' });
  fireEvent.click(delTplBtn);
  await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
  await waitFor(() => expect(removeMock).toHaveBeenCalledWith('tpl-1'));
});

it('支持从工作流 JSON 文件导入并创建新画布', async () => {
  pickJsonFileMock.mockResolvedValueOnce({
    fileName: 'coffee-workflow',
    content: JSON.stringify({
      format: 'gravity-canvas-workflow',
      version: 1,
      name: '跨机迁移咖啡工作流',
      nodes: [
        { id: 'n1', type: 'ImageGenNode', position: { x: 0, y: 0 }, data: { snapshot: { name: '首帧' } } },
      ],
      edges: [],
    }),
  });
  render(<CanvasPage />);
  const importBtn = await screen.findByRole('button', { name: '导入工作流' });
  fireEvent.click(importBtn);
  await waitFor(() =>
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '跨机迁移咖啡工作流',
        nodes: expect.arrayContaining([expect.objectContaining({ id: 'n1' })]),
      })
    )
  );
});

it('切换为「多图图文」模式时自动切 3:4 比例并按 photo_carousel 派发全自动任务', async () => {
  const dispatchMock = vi.mocked(window.gravity.canvas.dispatchAndRun);
  dispatchMock.mockResolvedValueOnce({
    canvas: { id: 'canvas-photo-1', name: '生活记忆套图', nodes: [], edges: [] } as never,
    plan: { title: '生活记忆套图', characters: [], scenes: [], shots: [], source: 'fallback' },
    runState: { status: 'idle', currentLayer: 0, totalLayers: 0, completedCount: 0, failedCount: 0, totalCount: 0, label: '', startedAt: null, finishedAt: null },
  });
  render(<CanvasPage />);
  await screen.findByText('山海咖啡冷萃种草');

  fireEvent.click(screen.getByRole('button', { name: '多图图文' }));
  expect(screen.getByLabelText('画面比例')).toHaveValue('3:4');
  expect(screen.getByLabelText('配图张数')).toHaveValue('4');

  const textarea = screen.getByPlaceholderText(/输入一句/);
  fireEvent.change(textarea, { target: { value: '钳多多生活记忆 4 图种草' } });
  fireEvent.click(screen.getByRole('button', { name: '仅建画布草稿' }));

  await waitFor(() =>
    expect(dispatchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        brief: '钳多多生活记忆 4 图种草',
        mode: 'photo_carousel',
        aspectRatio: '3:4',
        shotCount: 4,
        autoRun: false,
      }),
    ),
  );
});

it('从任务进入时同步切换图文和视频设置，不自动派发', async () => {
  const seed = { taskId: 'note', taskTitle: '记忆提醒', brief: '图文说明', nonce: 1,
    mode: 'photo_carousel' as const, aspectRatio: '3:4', shotCount: 4 };
  const { rerender } = render(<CanvasPage seedRequest={seed} taskId="note" />);
  expect(await screen.findByLabelText('配图张数')).toHaveValue('4');
  expect(screen.getByLabelText('画面比例')).toHaveValue('3:4');
  rerender(<CanvasPage taskId="clip" seedRequest={{ ...seed, taskId: 'clip',
    mode: 'video', aspectRatio: '9:16', shotCount: 6, nonce: 2 }} />);
  expect(screen.getByLabelText('镜头数量')).toHaveValue('6');
  expect(screen.getByLabelText('画面比例')).toHaveValue('9:16');
  expect(window.gravity.canvas.dispatchAndRun).not.toHaveBeenCalled();
});
