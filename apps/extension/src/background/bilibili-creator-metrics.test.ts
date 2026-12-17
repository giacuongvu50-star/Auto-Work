import { afterEach, expect, it, vi } from 'vitest';
import { readBilibiliCreatorMetrics } from './bilibili-creator-metrics';
import { parseVisibleCount, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
const task: CollectionTask = { protocolVersion: '1.0', taskId: 't', profileId: 'p', accountId: 'a', publishRecordId: 'r', platform: 'bilibili', expectedAccountId: '123', noteId: 'BV1kYpF6FEqw', url: 'https://www.bilibili.com/video/BV1kYpF6FEqw/' };
afterEach(() => vi.unstubAllGlobals());
it('读取完成后关闭临时管理页并恢复用户标签，向页面传入目标 BV 和账号', async () => {
  const metrics = { likes: parseVisibleCount('0'), favorites: parseVisibleCount('0'), comments: parseVisibleCount('0') };
  const tabs = { query: vi.fn(async () => [{ id: 1 }]), create: vi.fn(async () => ({ id: 2 })), sendMessage: vi.fn(async () => ({ metrics })), remove: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  vi.stubGlobal('chrome', { tabs });
  expect(await readBilibiliCreatorMetrics(task)).toEqual(metrics);
  expect(tabs.sendMessage).toHaveBeenCalledWith(2, { type: 'BILIBILI_CREATOR_METRICS', task });
  expect(tabs.remove).toHaveBeenCalledWith(2);
  expect(tabs.update).toHaveBeenCalledWith(1, { active: true });
});
it('管理页账号变更时停止，仍回收临时标签', async () => {
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { tabs: { query: async () => [], create: async () => ({ id: 2 }), sendMessage: async () => ({ error: 'B 站创作者登录账号与目标账号不一致' }), remove } });
  await expect(readBilibiliCreatorMetrics(task)).rejects.toThrow('账号不一致');
  expect(remove).toHaveBeenCalledWith(2);
});
