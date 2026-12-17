import { afterEach, expect, it, vi } from 'vitest';
import { ACCOUNT_READ_VERSION, type AccountReadResult } from '../../../../packages/core/src/collection/accounts/account-collection';
import { readAccountTab } from './readAccount';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('创作者首页冷启动超过旧的 6 秒窗口后仍可连接内容脚本', async () => {
  vi.useFakeTimers();
  const result = { protocolVersion: ACCOUNT_READ_VERSION, taskId: 'task', sourceAccountId: 'a'.repeat(24), loggedAccountId: 'a'.repeat(24), metrics: {} } as AccountReadResult;
  let attempts = 0;
  const remove = vi.fn(async () => {});
  const query = vi.fn(async (input: { windowId?: number }) => input.windowId === 20 ? [{ id: 7, windowId: 20 }] : []);
  vi.stubGlobal('chrome', { tabs: { query, create: vi.fn(async () => ({ id: 7 })), update: vi.fn(), sendMessage: vi.fn(async () => {
    attempts += 1;
    if (attempts <= 13) throw new Error('Receiving end does not exist');
    return { result };
  }) }, windows: { create: vi.fn(async () => ({ id: 20 })), remove } });
  const pending = readAccountTab({ protocolVersion: ACCOUNT_READ_VERSION, taskId: 'task', expectedAccountId: 'a'.repeat(24) });
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual(result);
  expect(attempts).toBe(14);
  expect(remove).toHaveBeenCalledExactlyOnceWith(20);
});
