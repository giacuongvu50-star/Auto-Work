import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ rm: vi.fn() }));
vi.mock('node:fs/promises', () => ({ rm: h.rm }));
import { cleanupReferenceFiles } from './referenceCleanup';
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); vi.restoreAllMocks(); });
it.each(['EBUSY', 'EPERM', 'EACCES'])('Windows 文件暂时占用 %s 后仍清理全部片段', async code => {
  vi.useFakeTimers();
  const path = String.raw`C:\用户\张 三\录制 #1\recording.partial.webm`;
  const locked = new Error('文件占用'); Object.assign(locked, { code });
  h.rm.mockRejectedValueOnce(locked).mockResolvedValue(undefined);
  const work = cleanupReferenceFiles([path, String.raw`C:\用户\张 三\录制 #1\recorder.html`]);
  await vi.runAllTimersAsync(); await work;
  expect(h.rm.mock.calls.filter(([file]) => file === path)).toHaveLength(2);
  expect(h.rm).toHaveBeenCalledTimes(3);
});
it('持续占用有有限重试，不把已完成视频或原始失败覆盖成清理异常', async () => {
  vi.useFakeTimers();
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  h.rm.mockRejectedValue(Object.assign(new Error('文件占用'), { code: 'EPERM' }));
  const work = cleanupReferenceFiles(['临时片段']);
  await vi.runAllTimersAsync(); await expect(work).resolves.toBeUndefined();
  expect(h.rm).toHaveBeenCalledTimes(5);
  expect(warning).toHaveBeenCalledOnce();
});
