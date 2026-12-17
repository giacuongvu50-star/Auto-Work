// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { zhihuVisualWorkIdentity } from './zhihu-visual-work';
import type { CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
const task = { platform: 'zhihu', noteId: '123', expectedAccountId: 'owner' } as CollectionTask;
const url = 'https://www.zhihu.com/creator/manage/creation/all?type=article';
function doc(html: string) { return new DOMParser().parseFromString(html, 'text/html'); }
it('returns only identity and the exact target link title, never metrics', () => {
  const page = doc('<a href="https://zhuanlan.zhihu.com/p/123">目标标题</a><div>999 阅读 88 赞同</div>');
  expect(zhihuVisualWorkIdentity(page, url, task, 'owner')).toEqual({ loggedId: 'owner', noteId: '123', title: '目标标题' });
});
it.each([null, 'other'])('requires independent logged-in identity', logged => expect(() => zhihuVisualWorkIdentity(doc(''), url, task, logged)).toThrow());
it('rejects identical titles on different IDs', () => expect(() => zhihuVisualWorkIdentity(doc('<a href="https://zhuanlan.zhihu.com/p/123">同名</a><a href="https://zhuanlan.zhihu.com/p/456">同名</a>'), url, task, 'owner')).toThrow('同名'));
it('rejects editor links and wrong pages', () => {
  expect(() => zhihuVisualWorkIdentity(doc('<a href="https://zhuanlan.zhihu.com/p/123/edit">标题</a>'), url, task, 'owner')).toThrow('唯一标题');
  expect(() => zhihuVisualWorkIdentity(doc(''), 'https://evil.test/', task, 'owner')).toThrow('离开');
});
it('binds the title header and ignores the second excerpt link to the same ID', () => {
  const page = doc('<a href="https://zhuanlan.zhihu.com/p/123">文章 外包签约时算的账 发布于 31 分钟前</a><a href="https://zhuanlan.zhihu.com/p/123">正文摘要及一些数字123</a><div>1 阅读 0 赞同</div>');
  expect(zhihuVisualWorkIdentity(page, url, task, 'owner').title).toBe('外包签约时算的账');
});
