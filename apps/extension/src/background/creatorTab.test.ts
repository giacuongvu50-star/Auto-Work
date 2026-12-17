import { afterEach, expect, it, vi } from 'vitest';
import { creatorUrl, openCreatorWorkspace, publishedUrlFrom } from './creatorTab';

/**
 * 知乎发布回执的**落点判据**。
 *
 * 那个账号的内容管理列表永远是空的(2026-09-23 实机,人肉看也是空的),列表核对永远
 * 走不通;而落点已经够说话:`/p/<id>` = 发布成功(未登录窗口能读到正文),
 * `/p/<id>/edit` = 还是草稿。判据锚死在**不带 `/edit`** 上,真出第三种落点就返 null
 * 退回老路 —— 宁可多等一轮,也不误报「已发布」。
 */
it('发布回执落点：/p/<id> 算，草稿页与别的页不算', () => {
  const article = "https://zhuanlan.zhihu.com/p/2086108662800578313";
  expect(publishedUrlFrom("zhihu", article)).toBe(article);
  expect(publishedUrlFrom("zhihu", `${article}?just_published=1`)).toBe(article);   // query 是噪声
  expect(publishedUrlFrom("zhihu", `${article}/edit`)).toBeNull();                  // 草稿编辑页
  expect(publishedUrlFrom("zhihu", "https://zhuanlan.zhihu.com/write")).toBeNull();
  expect(publishedUrlFrom("zhihu", "https://www.zhihu.com/creator/manage/creation/all")).toBeNull();
  expect(publishedUrlFrom("zhihu", null)).toBeNull();
  // 别的渠道没有这条判据 —— 它们的回执仍走作品列表
  expect(publishedUrlFrom("xiaohongshu", "https://www.xiaohongshu.com/explore/aaaaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

it('抖音新发布从独立首页开始，不能导航走旧编辑页', async () => {
  const update = vi.fn();
  const create = vi.fn(async () => ({ id: 2 }));
  vi.stubGlobal('chrome', { tabs: { query: async () => [{ id: 1, active: true, url: 'https://creator.douyin.com/creator-micro/content/post/video' }], update, create } });
  await expect(openCreatorWorkspace('douyin', 'home', { fresh: true })).resolves.toEqual({ id: 2 });
  expect(update).not.toHaveBeenCalled();
  expect(create).toHaveBeenCalledWith({ url: creatorUrl('douyin', 'home'), active: true });
});

it.each([
  ['douyin', 'https://creator.douyin.com/creator-micro/content/post/video'],
  ['douyin', 'https://creator.douyin.com/creator-micro/content/publish-media/image-text'],
  ['bilibili', 'https://member.bilibili.com/platform/upload/video/frame'],
] as const)('前台核对%s保留已有投稿与验证页面 %s', async (channel, url) => {
  const update = vi.fn();
  const create = vi.fn(async () => ({ id: 2 }));
  vi.stubGlobal('chrome', { tabs: { query: async () => [{ id: 1, active: true, url }], update, create } });
  await expect(openCreatorWorkspace(channel, 'notes')).resolves.toEqual({ id: 2 });
  expect(update).not.toHaveBeenCalled();
});

it('已有创作者页时复用同一标签并导航，不再创建新页', async () => {
  const update = vi.fn(async () => ({}));
  const create = vi.fn();
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => [{ id: 9, url: 'https://creator.xiaohongshu.com/new/home', active: true }]), update, create } });
  await expect(openCreatorWorkspace('xiaohongshu', 'notes')).resolves.toEqual({ id: 9 });
  expect(update).toHaveBeenCalledWith(9, { url: 'https://creator.xiaohongshu.com/new/note-manager', active: true });
  expect(create).not.toHaveBeenCalled();
});

it('没有创作者页时只创建一个工作台标签', async () => {
  const create = vi.fn(async () => ({ id: 10 }));
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => []), update: vi.fn(), create } });
  await expect(openCreatorWorkspace('xiaohongshu', 'home')).resolves.toEqual({ id: 10 });
  expect(create).toHaveBeenCalledOnce();
});

it('后台采集复用工作台但不抢占当前标签', async () => {
  const update = vi.fn(async () => ({}));
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => [{ id: 11, url: 'https://creator.xiaohongshu.com/new/home', active: false }]), update, create: vi.fn() } });
  await expect(openCreatorWorkspace('xiaohongshu', 'notes', { active: false })).resolves.toEqual({ id: 11 });
  expect(update).toHaveBeenCalledWith(11, { url: 'https://creator.xiaohongshu.com/new/note-manager', active: false });
});

it('后台读取优先挑非活跃标签，用户正在看的那个留着', async () => {
  const update = vi.fn(async () => ({}));
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => [
    { id: 21, url: 'https://creator.xiaohongshu.com/new/home', active: true },
    { id: 22, url: 'https://creator.xiaohongshu.com/new/home', active: false },
  ]), update, create: vi.fn() } });
  await expect(openCreatorWorkspace('xiaohongshu', 'notes', { active: false })).resolves.toEqual({ id: 22 });
  expect(update).toHaveBeenCalledWith(22, { url: 'https://creator.xiaohongshu.com/new/note-manager', active: false });
});

it('后台读取不碰发布页（可能正有人在写笔记），改用最小化临时窗口', async () => {
  const update = vi.fn(async () => ({}));
  const create = vi.fn(async () => ({ id: 30 }));
  const query = vi.fn(async (input: { windowId?: number }) => input.windowId === 30 ? [{ id: 12, windowId: 30 }] : [{ id: 11, url: 'https://creator.xiaohongshu.com/publish/publish', active: true }]);
  vi.stubGlobal('chrome', { tabs: { query, update, create: vi.fn() }, windows: { create, remove: vi.fn() } });
  await expect(openCreatorWorkspace('xiaohongshu', 'notes', { active: false })).resolves.toEqual({ id: 12, temporaryWindowId: 30 });
  expect(update).not.toHaveBeenCalled();
  expect(create).toHaveBeenCalledWith({ url: 'https://creator.xiaohongshu.com/new/note-manager?gravity_source=background_collection', focused: false, state: 'minimized' });
});

it('后台读取不导航用户正在看的首页', async () => {
  const update = vi.fn(async () => ({}));
  const create = vi.fn(async () => ({ id: 31 }));
  const query = vi.fn(async (input: { windowId?: number }) => input.windowId === 31 ? [{ id: 13, windowId: 31 }] : [{ id: 11, url: 'https://creator.xiaohongshu.com/new/home', active: true }]);
  vi.stubGlobal('chrome', { tabs: { query, update, create: vi.fn() }, windows: { create, remove: vi.fn() } });
  await expect(openCreatorWorkspace('xiaohongshu', 'home', { active: false })).resolves.toEqual({ id: 13, temporaryWindowId: 31 });
  expect(update).not.toHaveBeenCalled();
});

it('发布仍复用当前标签并切到前台（高风险操作行为不变）', async () => {
  const update = vi.fn(async () => ({}));
  const create = vi.fn();
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => [{ id: 11, url: 'https://creator.xiaohongshu.com/new/home', active: true }]), update, create } });
  await expect(openCreatorWorkspace('xiaohongshu', 'publish')).resolves.toEqual({ id: 11 });
  expect(update).toHaveBeenCalledWith(11, { url: 'https://creator.xiaohongshu.com/publish/publish', active: true });
  expect(create).not.toHaveBeenCalled();
});

it('小红书未提交的续传新建发布页，保留上一轮已有图片的编辑页', async () => {
  const update = vi.fn();
  const create = vi.fn(async () => ({ id: 12 }));
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => [{ id: 11, url: 'https://creator.xiaohongshu.com/publish/publish', active: true }]), update, create } });
  await expect(openCreatorWorkspace('xiaohongshu', 'publish', { fresh: true })).resolves.toEqual({ id: 12 });
  expect(create).toHaveBeenCalledWith({ url: 'https://creator.xiaohongshu.com/publish/publish', active: true });
  expect(update).not.toHaveBeenCalled();
});

/**
 * 渠道入口表 —— 加渠道时真正会踩的地方。
 *
 * 这几条锁的是「入口表按**用途**给,缺的用途明确报错」:原先只有 `CREATOR_ORIGIN` +
 * 一个闭合的路径 union,全部写死小红书。加知乎后如果只是把字符串换掉,很容易在某个
 * 用途上漏配 —— 而漏配的表现是**打开一个 404 页再让人猜**。
 */
it('知乎的发布页与作品列表页在不同域名（这正是表里存完整 URL 的原因）', () => {
  expect(creatorUrl('zhihu', 'publish')).toBe('https://zhuanlan.zhihu.com/write');
  expect(creatorUrl('zhihu', 'notes')).toContain('www.zhihu.com');
});

it('渠道没有该用途时返 null，而不是拼一个不存在的路径', async () => {
  // 知乎没有我们要用的「创作者后台首页」(它的采集走公开内容页,不经过后台)
  expect(creatorUrl('zhihu', 'home')).toBeNull();
  // B站只登记已知投稿入口，作品管理页仍没有实测地址。
  expect(creatorUrl('bilibili', 'publish')).toBe('https://member.bilibili.com/platform/upload/video/frame');
  expect(creatorUrl('bilibili', 'notes')).toBe('https://member.bilibili.com/platform/upload-manager/article?group=pubed&page=1');
  // 抖音的发布页 2026-09-28 实机确认并登记了(上一版这里钉的是 null,那条注释留了话说
  // 「实测拿到之后记得翻过来」—— 就是这一次)。
  expect(creatorUrl('douyin', 'publish')).toBe('https://creator.douyin.com/creator-micro/content/upload');
  // 2026-09-29 登录后实测作品管理页地址。
  expect(creatorUrl('douyin', 'notes')).toBe('https://creator.douyin.com/creator-micro/content/manage');
  vi.stubGlobal('chrome', { tabs: { query: vi.fn(async () => []), update: vi.fn(), create: vi.fn() } });
  await expect(openCreatorWorkspace('zhihu', 'home')).rejects.toThrow();
});
