import { afterEach, expect, it, vi } from 'vitest';
import { readAccountTab } from './readAccount';
import { douyinAccountMetrics } from '../platforms/douyin-account';
import type { AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
const id = 'MS4wLjABAAAAabcdefghijklmnop';
const task: AccountReadTask = { protocolVersion: 'account-v2', platform: 'douyin', taskId: 'task', expectedAccountId: id };
function setup() {
  const result = { protocolVersion: 'account-v2', platform: 'douyin', taskId: 'task', sourceAccountId: id, loggedAccountId: id, metrics: douyinAccountMetrics({ status_code: 0, user: { sec_uid: id, follower_count: 123 } }) };
  const tabs = { create: vi.fn(async () => ({ id: 7 })), remove: vi.fn(async () => {}), update: vi.fn(async () => ({})), sendMessage: vi.fn(async (): Promise<unknown> => ({ result })) };
  vi.stubGlobal('chrome', { tabs });
  return { tabs, result };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('抖音任务分发到本人主页，完成后关闭自己创建的页面', async () => {
  const { tabs, result } = setup();
  await expect(readAccountTab(task)).resolves.toEqual(result);
  expect(tabs.create).toHaveBeenCalledWith({ url: 'https://www.douyin.com/user/self', active: false });
  expect(tabs.remove).toHaveBeenCalledWith(7);
});
it('冷启动等待脚本就绪，拒绝把空回复当作统计', async () => {
  vi.useFakeTimers(); const { tabs } = setup();
  tabs.sendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist')).mockResolvedValueOnce({});
  const work = readAccountTab(task); await vi.runAllTimersAsync();
  await expect(work).resolves.toMatchObject({ platform: 'douyin' });
  expect(tabs.sendMessage).toHaveBeenCalledTimes(3);
});
it('账号不符关闭自建页面且不再重试', async () => {
  const { tabs, result } = setup();
  tabs.sendMessage.mockResolvedValue({ result: { ...result, loggedAccountId: 'MS4wLjABAAAAotheraccount' } });
  await expect(readAccountTab(task)).rejects.toThrow('不一致');
  expect(tabs.remove).toHaveBeenCalledWith(7); expect(tabs.update).not.toHaveBeenCalled();
  expect(tabs.sendMessage).toHaveBeenCalledOnce();
});
it('登录未完成超时关闭页面，提示处理后重新刷新', async () => {
  vi.useFakeTimers(); const { tabs } = setup();
  tabs.sendMessage.mockResolvedValue({ error: '尚未读取到本人资料，请完成登录或验证后重试' });
  const work = readAccountTab(task); const failure = expect(work).rejects.toThrow('媒体账号中心');
  await vi.runAllTimersAsync(); await failure;
  expect(tabs.remove).toHaveBeenCalledWith(7);
});
it('取消读取关闭页面且丢弃迟到结果', async () => {
  vi.useFakeTimers(); const { tabs } = setup(); const controller = new AbortController();
  tabs.sendMessage.mockImplementation(async () => { controller.abort(); return {}; });
  const work = readAccountTab(task, { signal: controller.signal });
  await expect(work).rejects.toThrow();
  expect(tabs.remove).toHaveBeenCalledWith(7); expect(tabs.update).not.toHaveBeenCalled();
});
it('任务身份不合法时不打开浏览器页面', async () => {
  const { tabs } = setup();
  await expect(readAccountTab({ ...task, expectedAccountId: 'bad' })).rejects.toThrow('不合法');
  expect(tabs.create).not.toHaveBeenCalled();
});
