import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaQueue } from './media/usage/mediaQueue';
import { PromptQueue } from './media/usage/promptQueue';
import { ContentHistory } from './analytics/growth/contentHistory';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function localFile(name: string) {
  const root = mkdtempSync(join(tmpdir(), 'gravity-windows-media-'));
  roots.push(root);
  return join(root, '中文用户 空格', 'Gravity 工作空间', name);
}

it.each([
  String.raw`C:\Users\张 三\AppData\Roaming\Gravity\assets\方案 #1%\图.png`,
  String.raw`\\server\素材共享\方案 #1%\图.png`,
])('生成队列在中文目录覆盖保存并重启后保留 Windows 路径：%s', async filePath => {
  const deps = { file: localFile('media-jobs.json'), profile: () => 'profile', changed: vi.fn(), execute: vi.fn(async () => ({ ok: true, filePath, assetId: 'asset' })) };
  const queue = new MediaQueue(deps);
  queue.start('profile', { taskId: 'task', variantId: 'variant', kind: 'image', pages: [{ index: 0, input: { prompt: '中文画面' } }] });
  await vi.waitFor(() => expect(queue.list('profile')[0].state).toBe('succeeded'));
  const restored = new MediaQueue(deps);
  expect(restored.list('profile')[0].pages[0].result?.filePath).toBe(filePath);
  expect(deps.execute).toHaveBeenCalledTimes(1);
});

it('描述队列与文案历史在中文含空格目录可反复保存和恢复', async () => {
  const deps = { file: localFile('prompt-jobs.json'), profile: () => 'profile', changed: vi.fn(), execute: vi.fn(async () => ({ ok: true, prompt: '新的画面描述' })) };
  const queue = new PromptQueue(deps);
  queue.start('profile', { taskId: 'task', variantId: 'variant', scope: 'draft', kind: 'image', count: 1, mode: 'pages', pages: [{ index: 0, before: '原描述', input: { taskId: 'task', variantId: 'variant', kind: 'image' } }] });
  await vi.waitFor(() => expect(queue.list('profile')[0].state).toBe('succeeded'));
  expect(new PromptQueue(deps).list('profile')[0].pages[0].output?.prompt).toBe('新的画面描述');
  const file = localFile('copy-history.json');
  const history = new ContentHistory(file);
  const variant = { id: 'variant', title: '标题', body: '初稿', hashtags: ['记录'] };
  const content = { id: 'content', channel: 'bilibili' as const, format: 'note' as const, variants: [variant], usedAssetIds: [], createdAt: 1 };
  history.capture('profile', content, [{ ...variant, body: '二稿' }]);
  history.capture('profile', { ...content, variants: [{ ...variant, body: '二稿' }] }, [{ ...variant, body: '三稿' }]);
  expect(new ContentHistory(file).list('profile', 'content').map(row => row.body)).toEqual(['二稿', '初稿']);
});
