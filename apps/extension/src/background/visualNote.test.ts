import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readVisualNote, visualNoteMetrics } from './visualNote';
import { runVisualBrowser } from './visualBrowser';
import type { CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
vi.mock('./visualBrowser', () => ({ runVisualBrowser: vi.fn() }));
const task: CollectionTask = { protocolVersion: '1.0', taskId: 't', profileId: 'p', accountId: 'a', publishRecordId: 'r', platform: 'zhihu', expectedAccountId: 'my-account', noteId: '123', url: 'https://zhuanlan.zhihu.com/p/123' };
const counts = { title: '目标文章', views: '1.2万', likes: '0', comments: null, favorites: '2' };
let tabs: any;
beforeEach(() => {
  tabs = { create: vi.fn(async () => ({ id: 9 })), get: vi.fn(async () => ({ url: 'https://www.zhihu.com/creator/manage/creation/all?type=article' })), sendMessage: vi.fn(async () => ({ loggedId: 'my-account', noteId: '123', title: '目标文章' })), remove: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  vi.stubGlobal('chrome', { tabs }); vi.mocked(runVisualBrowser).mockResolvedValue(counts);
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); vi.useRealTimers(); });
it('keeps approximation, explicit zero and missing values separate', () => {
  expect(visualNoteMetrics(counts, '目标文章')).toMatchObject({ views: { value: 12000, precision: 'approximate' }, likes: { value: 0 }, comments: { value: null } });
});
it.each([{ ...counts, title: '别人的文章' }, { ...counts, likes: 0 }, { ...counts, likes: '赞同' }, { ...counts, extra: '1' }])('rejects wrong title or fabricated metric formats', raw => expect(() => visualNoteMetrics(raw, '目标文章')).toThrow());
it('uses screenshots and only identity messages, returns existing save contract', async () => {
  const batch = await readVisualNote(task, vi.fn());
  expect(batch).toMatchObject({ noteId: '123', loggedAccountId: 'my-account', metrics: { views: { value: 12000 }, comments: { value: null } } });
  expect(tabs.sendMessage.mock.calls.every((c: any[]) => c[1].type === 'VISUAL_WORK_IDENTITY')).toBe(true);
  expect(runVisualBrowser).toHaveBeenCalledWith(9, expect.objectContaining({ mode: 'read', fields: { title: '目标文章' }, verify: expect.any(Function) }), expect.any(Function));
  expect(tabs.remove).toHaveBeenCalledWith(9);
});
it.each(['account', 'work', 'page', 'title'])('rejects %s changes after model response', async change => {
  vi.mocked(runVisualBrowser).mockImplementation(async () => {
    if (change === 'page') tabs.get.mockResolvedValue({ url: 'https://www.zhihu.com/creator/manage/creation/all?type=answer' });
    else tabs.sendMessage.mockResolvedValue({ loggedId: change === 'account' ? 'other' : 'my-account', noteId: change === 'work' ? '456' : '123', title: change === 'title' ? '改名' : '目标文章' });
    return counts;
  });
  await expect(readVisualNote(task, vi.fn())).rejects.toThrow(/不一致|离开/);
  expect(tabs.remove).not.toHaveBeenCalled();
});
it('does not fall back after planner failure', async () => {
  vi.mocked(runVisualBrowser).mockRejectedValue(Error('模型故障'));
  await expect(readVisualNote(task, vi.fn())).rejects.toThrow('模型故障');
  expect(tabs.sendMessage.mock.calls.every((c: any[]) => c[1].type === 'VISUAL_WORK_IDENTITY')).toBe(true);
});
it('discards model output after cancellation', async () => {
  const controller = new AbortController();
  vi.mocked(runVisualBrowser).mockImplementation(async () => { controller.abort(); return counts; });
  await expect(readVisualNote(task, vi.fn(), { signal: controller.signal })).rejects.toThrow('取消');
  expect(tabs.remove).toHaveBeenCalledWith(9); expect(tabs.update).not.toHaveBeenCalled();
});
it('bounds unresponsive identity and never calls model without identity', async () => {
  vi.useFakeTimers(); tabs.sendMessage.mockImplementation(() => new Promise(() => {}));
  const failure = expect(readVisualNote(task, vi.fn())).rejects.toThrow('超时');
  await vi.runAllTimersAsync(); await failure; expect(runVisualBrowser).not.toHaveBeenCalled();
});
it('rejects an all-missing screenshot without overwriting prior data', async () => {
  vi.mocked(runVisualBrowser).mockResolvedValue({ title: '目标文章', views: null, likes: null, comments: null, favorites: null });
  await expect(readVisualNote(task, vi.fn())).rejects.toThrow('可识别指标');
});
it('validates task URL before opening any page', async () => {
  await expect(readVisualNote({ ...task, url: 'https://evil.test/p/123' }, vi.fn())).rejects.toThrow('任务无效');
  expect(tabs.create).not.toHaveBeenCalled();
});
