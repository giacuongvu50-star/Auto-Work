import { afterEach, expect, it, vi } from 'vitest';
import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
const state = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('./creator-identity', () => ({ currentCreatorId: () => null }));
vi.mock('./zhihu-identity', () => ({ currentZhihuId: () => state.id }));
vi.mock('./douyin-identity', () => ({ currentDouyinId: () => null }));
vi.mock('../platforms/publish-page', () => ({ pageFor: () => ({}) }));
vi.mock('../platforms/bilibili-publish', () => ({ currentBilibiliMid: vi.fn(), selectBilibiliReceiptFilter: vi.fn() }));
import { publishingMessage } from './publishing';
const command = { channel: 'zhihu', expectedAccountId: '77-83-6-35-27' } as PublishCommand;
afterEach(() => { state.id = null; vi.useRealTimers(); vi.unstubAllGlobals(); });
function setup() { vi.useFakeTimers(); vi.stubGlobal('location', { origin: 'https://zhuanlan.zhihu.com', pathname: '/write' }); }
it('等待页面自身登录响应再放行视觉准备', async () => {
  setup();
  const pending = publishingMessage({ action: 'visual-identity', command });
  setTimeout(() => { state.id = command.expectedAccountId; }, 400);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBe(true);
});
it('身份一直缺失时八秒内停止', async () => {
  setup();
  const pending = expect(publishingMessage({ action: 'visual-identity', command })).rejects.toThrow('尚未确认');
  await vi.advanceTimersByTimeAsync(8000); await pending;
});
it('已有身份不一致时立即停止，不等待或放行', async () => {
  setup(); state.id = 'another-user';
  await expect(publishingMessage({ action: 'visual-identity', command })).rejects.toThrow('不一致');
  expect(vi.getTimerCount()).toBe(0);
});
