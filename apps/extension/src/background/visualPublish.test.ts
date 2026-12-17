import { beforeEach, expect, it, vi } from 'vitest';
const runtime = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./visualBrowser', () => ({ runVisualBrowser: runtime.run }));
import { VisualPublishPage } from './visualPublish';
import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
const command = () => ({ channel: 'xiaohongshu', jobId: 'job', executionId: 'execution', expectedAccountId: 'a'.repeat(24), title: '本次标题', body: '本次正文', images: [], format: 'image_text' }) as unknown as PublishCommand;
const make = (c: PublishCommand) => new VisualPublishPage(c, 1, vi.fn(), async () => {}, async () => ({ 'media-0.png': '/tmp/approved.png' }), vi.fn(), new AbortController().signal);
const point = { ready: true, x: .5, y: .8, label: '发布' };
beforeEach(() => { runtime.run.mockReset(); runtime.run.mockResolvedValue(point); });
it('fills only approved content and media through screenshot workflow', async () => {
  await make({ ...command(), images: [{ name: 'media-0.png' }] } as PublishCommand).fill();
  expect(runtime.run).toHaveBeenCalledWith(1, expect.objectContaining({ mode: 'edit', fields: { title: '本次标题', body: '本次正文' }, files: { 'media-0.png': '/tmp/approved.png' } }), expect.any(Function));
});
it('纯文案发布不请求素材副本', async () => {
  const files = vi.fn(async () => { throw Error('不应请求素材'); });
  await new VisualPublishPage({ ...command(), channel: 'zhihu' }, 1, vi.fn(), async () => {}, files, vi.fn(), new AbortController().signal).fill();
  expect(files).not.toHaveBeenCalled();
  expect(runtime.run.mock.calls[0][1].files).toEqual({});
});
it('verification cannot click', async () => { await make(command()).verify(); expect(runtime.run.mock.calls[0][1].commitPoint).toBeUndefined(); });
it('refuses submit without durable server permit', async () => { await expect(make(command()).verify(true)).rejects.toThrow('许可'); expect(runtime.run).not.toHaveBeenCalled(); });
it('refuses auto submit on manual task even with permit', async () => { await expect(make({ ...command(), manualSubmit: true, submittedAt: Date.now() }).verify(true)).rejects.toThrow(); });
it('consumes final click only once', async () => {
  runtime.run.mockImplementation(async (_: number, task: any) => { task.commitPoint?.(point); return point; });
  const page = make({ ...command(), submittedAt: Date.now() });
  await page.verify(true); await expect(page.verify(true)).rejects.toThrow('已经提交');
  expect(runtime.run).toHaveBeenCalledTimes(1);
});
it('ambiguous final button stops rather than guessing', async () => {
  runtime.run.mockResolvedValue({ ready: true, x: .4, y: .2, label: '保存草稿' });
  await expect(make(command()).verify()).rejects.toThrow('发布按钮');
});

it('does not invent upload or hashtag controls for a text-only Zhihu article', async () => {
  await make({ ...command(), channel: 'zhihu', hashtags: ['独立开发'] }).fill();
  const task = runtime.run.mock.calls[0][1];
  expect(task.fields).toEqual({ title: '本次标题', body: '本次正文' });
  expect(task.goal).not.toContain('将 fields.tags');
  expect(task.goal).not.toContain('先选择正确的上传入口');
});
