import { afterEach, expect, it, vi } from 'vitest';
import { readCreatorWorkMetrics } from './creator-work-metrics';
import type { CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
const task = { platform: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/123', noteId: '123', expectedAccountId: 'owner' } as CollectionTask;
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
it.each([{ loginRequired: true }, { error: '账号不一致' }])('登录或身份失败后也关闭自建后台页 %j', async response => {
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { tabs: { query: async () => [{ id: 1 }], create: async () => ({ id: 2 }), sendMessage: async () => response, remove, update: vi.fn(async () => {}) } });
  await expect(readCreatorWorkMetrics(task)).rejects.toThrow();
  expect(remove).toHaveBeenCalledExactlyOnceWith(2);
});
it('后台始终无数据，超时后关闭临时页而非保留给下一轮', async () => {
  vi.useFakeTimers();
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { tabs: { query: async () => [], create: async () => ({ id: 2 }), sendMessage: async () => ({}), remove, reload: vi.fn(async () => {}) } });
  const pending = readCreatorWorkMetrics(task);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBeNull();
  expect(remove).toHaveBeenCalledExactlyOnceWith(2);
});
