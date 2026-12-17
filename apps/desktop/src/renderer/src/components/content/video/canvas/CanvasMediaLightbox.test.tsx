// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { CanvasMediaLightbox } from './CanvasMediaLightbox';
import { canvasStore } from './canvasStore';

beforeEach(() => {
  Object.defineProperty(window, 'gravity', {
    configurable: true,
    value: {
      canvas: {
        update: vi.fn().mockResolvedValue({}),
        openMedia: vi.fn().mockResolvedValue({ ok: true }),
        exportFile: vi.fn().mockResolvedValue({ canceled: true }),
      },
    },
  });
  canvasStore.reset();
  canvasStore.hydrate({
    id: 'c-lightbox',
    profileId: 'p1',
    taskId: null,
    name: '抽卡测试画布',
    isTemplate: false,
    nodes: [
      {
        id: 'img_1',
        type: 'ImageGenNode',
        position: { x: 0, y: 0 },
        data: {
          snapshot: { name: '主角定妆', media_url: '/tmp/v2.png' },
          params: { prompt: '电影级主角特写' },
          active_version_id: 'v2',
          versions: [
            { id: 'v1', url: '/tmp/v1.png', model: 'image-01', prompt: '版本1', created_at: '2026-12-08T00:00:00Z' },
            { id: 'v2', url: '/tmp/v2.png', model: 'image-01', prompt: '版本2', created_at: '2026-12-08T00:01:00Z' },
          ],
        },
      },
    ],
    edges: [],
    viewport: null,
    runState: null,
    finalAssetId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
});

afterEach(() => {
  canvasStore.reset();
  cleanup();
});

it('支持多版本 A/B 抽卡对比并一键设为生效版本', () => {
  canvasStore.openLightbox('img_1', true);
  render(<CanvasMediaLightbox />);

  expect(screen.getByRole('dialog', { name: '主角定妆 预览灯箱' })).toBeInTheDocument();
  expect(screen.getByLabelText('选择 A 侧版本')).toBeInTheDocument();
  expect(screen.getByLabelText('选择 B 侧版本')).toBeInTheDocument();

  // 将 A 侧（V1）设为生效版本
  fireEvent.click(screen.getByRole('button', { name: '设为生效版本' }));
  const updated = canvasStore.getState().nodes.find((n) => n.id === 'img_1');
  expect(updated?.data.active_version_id).toBe('v1');
  expect(updated?.data.snapshot?.media_url).toBe('/tmp/v1.png');

  // 切回单图精看并删除当前版本，保留剩余版本
  fireEvent.click(screen.getByRole('button', { name: '单图精看' }));
  fireEvent.click(screen.getByRole('button', { name: /删除此版本/ }));
  const afterDelete = canvasStore.getState().nodes.find((n) => n.id === 'img_1');
  expect(afterDelete?.data.versions?.length).toBe(1);
  expect(afterDelete?.data.active_version_id).toBe('v2');
});
