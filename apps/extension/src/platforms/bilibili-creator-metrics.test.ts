// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { bilibiliCreatorMetrics } from './bilibili-creator-metrics';
import type { CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
const task: CollectionTask = { protocolVersion: '1.0', taskId: 't', profileId: 'p', accountId: 'a', publishRecordId: 'r', platform: 'bilibili', expectedAccountId: '123', noteId: 'BV1kYpF6FEqw', url: 'https://www.bilibili.com/video/BV1kYpF6FEqw/' };
beforeEach(() => {
  history.replaceState({}, '', '/platform/upload-manager/article?group=pubed&page=1');
  document.body.innerHTML = '<div class="split-item active"><a class="txt-item">已通过 2</a></div><div class="article-card"><div class="meta-title"><a class="name" href="//www.bilibili.com/video/BV1kYpF6FEqw/">测试</a></div><div class="view-stat" title="点赞"><span class="icon-text">0</span></div><div class="view-stat" title="收藏"><span class="icon-text">0</span></div><div class="view-stat" title="评论"><span class="icon-text">0</span></div><div class="view-stat" title="硬币"><span class="icon-text">999</span></div></div>';
});
it('唯一 BV 和本人账号匹配后读取明确零值，不把投币作为收藏', () => {
  const metrics = bilibiliCreatorMetrics(document, task, '123')!;
  expect([metrics.likes.value, metrics.favorites.value, metrics.comments.value]).toEqual([0, 0, 0]);
  expect(metrics.views?.value).toBeNull();
});
it('兼容实机新版已发布筛选，仍要求唯一作品和本人身份', () => {
  document.querySelector('.txt-item')!.textContent = '已发布 1';
  expect(bilibiliCreatorMetrics(document, task, '123')?.likes.value).toBe(0);
  expect(() => bilibiliCreatorMetrics(document, task, '456')).toThrow('账号不一致');
  document.querySelector('.txt-item')!.textContent = '未通过 1';
  expect(bilibiliCreatorMetrics(document, task, '123')).toBeNull();
});
it('错账号、重复 BV、旧筛选和缺失指标不能认领', () => {
  expect(() => bilibiliCreatorMetrics(document, task, '456')).toThrow('账号不一致');
  const card = document.querySelector('.article-card')!;
  card.insertAdjacentHTML('afterend', card.outerHTML);
  expect(bilibiliCreatorMetrics(document, task, '123')).toBeNull();
  card.nextElementSibling!.remove();
  document.querySelector('.txt-item')!.textContent = '进行中 2';
  expect(bilibiliCreatorMetrics(document, task, '123')).toBeNull();
  document.querySelector('.txt-item')!.textContent = '已通过 2';
  document.querySelector('[title="收藏"]')!.remove();
  expect(bilibiliCreatorMetrics(document, task, '123')?.favorites.value).toBeNull();
});
it('同一BV的播放量保留精确数、约数和缺失，不使用硬币数字', () => {
  document.querySelector('.article-card')!.insertAdjacentHTML('beforeend', '<div class="view-stat" title="播放"><span class="icon-text">123</span></div>');
  expect(bilibiliCreatorMetrics(document, task, '123')?.views).toMatchObject({ value: 123, rawText: '123', precision: 'exact' });
  document.querySelector('[title="播放"] .icon-text')!.textContent = '1.2万';
  expect(bilibiliCreatorMetrics(document, task, '123')?.views).toMatchObject({ value: 12000, precision: 'approximate' });
});
