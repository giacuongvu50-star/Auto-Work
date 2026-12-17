import { expect, it } from 'vitest';
import { visualAccountMetrics } from './visualAccount';
it('keeps approximate screenshot numbers and missing values distinct', () => {
  const m = visualAccountMetrics({ followerCount: '1.2万', followingCount: '0', noteCount: '18', totalLikes: null });
  expect(m.followerCount).toMatchObject({ value: 12000, precision: 'approximate', rawText: '1.2万' });
  expect(m.followingCount.value).toBe(0);
  expect(m.totalLikes.value).toBe(null);
});
it('rejects invented numeric values without raw text and omitted fields', () => {
  expect(() => visualAccountMetrics({ followerCount: 12000 })).toThrow();
  expect(() => visualAccountMetrics({})).toThrow();
});

import { afterEach, vi } from 'vitest';
import { readVisualAccount, isVisualAccountPage } from './visualAccount';
import { runVisualBrowser } from './visualBrowser';
vi.mock('./visualBrowser', () => ({ runVisualBrowser: vi.fn() }));
const ownId = 'MS4wLjABAAAAabcdefghijklmnop';
const accountTask = { protocolVersion: 'account-v2' as const, platform: 'douyin' as const, taskId: 'read-1', expectedAccountId: ownId };
const rawCounts = { followerCount: '123', followingCount: '0', noteCount: '18', totalLikes: '1.2万' };
function browser() {
  const tabs = { create: vi.fn(async () => ({ id: 9 })), get: vi.fn(async () => ({ url: 'https://www.douyin.com/user/self' })),
    sendMessage: vi.fn(async () => ({ id: ownId })), update: vi.fn(async () => ({})), remove: vi.fn(async () => {}) };
  vi.stubGlobal('chrome', { tabs });
  vi.mocked(runVisualBrowser).mockResolvedValue(rawCounts);
  return tabs;
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); vi.useRealTimers(); });
it('只接受本人统计页，拒绝同站其他主页与作品页', () => {
  expect(isVisualAccountPage('https://www.douyin.com/user/self?x=1', 'douyin')).toBe(true);
  expect(isVisualAccountPage('https://www.douyin.com/user/another-account', 'douyin')).toBe(false);
  expect(isVisualAccountPage('https://www.douyin.com/video/123', 'douyin')).toBe(false);
});
it('视觉统计经过身份复核和原文校验后返回并关闭自建标签', async () => {
  const tabs = browser();
  const result = await readVisualAccount(accountTask, vi.fn());
  expect(result.metrics.followerCount.value).toBe(123);
  expect(result.metrics.totalLikes.precision).toBe('approximate');
  expect(tabs.sendMessage).toHaveBeenCalledTimes(2);
  expect(tabs.remove).toHaveBeenCalledWith(9);
});
it.each(['page', 'identity'])('模型返回前 %s 改变时拒绝结果并保留页面', async change => {
  const tabs = browser();
  vi.mocked(runVisualBrowser).mockImplementation(async () => {
    if (change === 'page') tabs.get.mockResolvedValue({ url: 'https://www.douyin.com/user/another-account' });
    else tabs.sendMessage.mockResolvedValue({ id: 'MS4wLjABAAAAanotheraccount' });
    return rawCounts;
  });
  await expect(readVisualAccount(accountTask, vi.fn())).rejects.toThrow(change === 'page' ? '离开' : '不一致');
  expect(tabs.remove).not.toHaveBeenCalled(); expect(tabs.update).toHaveBeenCalledWith(9, { active: true });
});
it('取消后丢弃模型结果并关闭标签，不把页面强行置前', async () => {
  const tabs = browser(), controller = new AbortController();
  vi.mocked(runVisualBrowser).mockImplementation(async () => { controller.abort(); return rawCounts; });
  await expect(readVisualAccount(accountTask, vi.fn(), { signal: controller.signal })).rejects.toThrow('取消');
  expect(tabs.remove).toHaveBeenCalledWith(9); expect(tabs.update).not.toHaveBeenCalled();
});
it('身份消息不响应时有界结束并保留页面', async () => {
  vi.useFakeTimers(); const tabs = browser(); tabs.sendMessage.mockImplementation(() => new Promise(() => {}));
  const pending = readVisualAccount(accountTask, vi.fn()); const failure = expect(pending).rejects.toThrow('超时');
  await vi.runAllTimersAsync(); await failure;
  expect(runVisualBrowser).not.toHaveBeenCalled(); expect(tabs.update).toHaveBeenCalled();
});
it('首次标签页尚未导航到本人主页时等待加载，不误报离开页面', async () => {
  vi.useFakeTimers(); const tabs = browser();
  tabs.get.mockResolvedValueOnce({ url: 'about:blank' });
  const pending = readVisualAccount(accountTask, vi.fn()); await vi.runAllTimersAsync();
  await expect(pending).resolves.toMatchObject({ loggedAccountId: ownId });
  expect(tabs.remove).toHaveBeenCalledWith(9);
});

it('小红书首页不把模型猜测的笔记数或获赞收藏合计写回', async () => {
  const tabs = browser();
  const id = '6a9f7a40000000001400c401';
  tabs.get.mockResolvedValue({ url: 'https://creator.xiaohongshu.com/new/home' });
  tabs.sendMessage.mockResolvedValue({ id });
  vi.mocked(runVisualBrowser).mockResolvedValue({ followerCount: '0', followingCount: '0', noteCount: '0', totalLikes: '158' });
  const result = await readVisualAccount({ protocolVersion: 'account-v1', taskId: 'xhs-1', expectedAccountId: id }, vi.fn());
  expect(result.metrics.followerCount.value).toBe(0);
  expect(result.metrics.followingCount.value).toBe(0);
  expect(result.metrics.noteCount.value).toBeNull();
  expect(result.metrics.totalLikes.value).toBeNull();
});
