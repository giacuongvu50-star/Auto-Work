import { afterEach, describe, expect, it, vi } from 'vitest';
import { findPublishedNote } from './published-note';
// channel 是必填:core 的 validatePublishedNote 拿它选 URL 解析器,漏了会把所有页面
// 判成「与所选账号或标题不符」。本文件三个用例都走小红书详情页。
const task = { requestId: 'r', channel: 'xiaohongshu' as const, expectedAccountId: 'a'.repeat(24), title: '标题' };
const url = `https://www.xiaohongshu.com/explore/${'b'.repeat(24)}`;
afterEach(() => vi.unstubAllGlobals());
function stubChrome(value: any) {
  const send = value.tabs.sendMessage;
  value.tabs.sendMessage = (id: number, message: { type: string }) => message.type === 'PUBLISHED_PAGE_READY' ? Promise.resolve(null) : send(id, message);
  vi.stubGlobal('chrome', value);
}
it('已登记的小红书作品在新列表文档核对，成功后关闭临时页并保留原页', async () => {
  const create = vi.fn(async () => ({ id: 9 }));
  const remove = vi.fn(async () => {});
  const reload = vi.fn();
  const sendMessage = vi.fn(async () => ({ result: { requestId: task.requestId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, title: task.title, url } }));
  stubChrome({ tabs: {
    query: async (query: any) => query.active ? [{ id: 1, url: 'https://creator.xiaohongshu.com/new/note-manager' }] : [],
    create, remove, reload, sendMessage,
  } });
  await expect(findPublishedNote({ ...task, expectedNoteId: 'b'.repeat(24) })).resolves.toMatchObject({ url });
  expect(create).toHaveBeenCalledWith({ url: 'https://creator.xiaohongshu.com/new/note-manager', active: true });
  expect(sendMessage).toHaveBeenCalledWith(9, expect.objectContaining({ type: 'READ_PUBLISHED_NOTE' }));
  expect(remove).toHaveBeenCalledExactlyOnceWith(9);
  expect(reload).not.toHaveBeenCalled();
});
it('小红书创作者身份过期时自动刷新一次并重新核对，不要求重新发布', async () => {
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ error: '尚未读取到创作者当前账号 ID；请重新加载新版插件，并关闭此页后从 Gravity 重新发起发布' })
    .mockResolvedValueOnce({ result: { requestId: task.requestId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, title: task.title, url } });
  const reload = vi.fn(async () => {});
  stubChrome({ tabs: {
    query: async (query: any) => query.active ? [{ id: 1, url: 'https://creator.xiaohongshu.com/new/note-manager' }] : [],
    sendMessage, reload, get: async () => ({ status: 'complete' }),
  } });
  await expect(findPublishedNote(task)).resolves.toMatchObject({ url });
  expect(reload).toHaveBeenCalledExactlyOnceWith(1);
  expect(sendMessage).toHaveBeenCalledTimes(2);
});
it('创作者账号不一致时不刷新重试，也不保存作品', async () => {
  const sendMessage = vi.fn(async () => ({ error: '当前创作者账号与 Gravity 所选账号不一致，已停止发布' }));
  const reload = vi.fn();
  stubChrome({ tabs: {
    query: async (query: any) => query.active ? [{ id: 1, url: 'https://creator.xiaohongshu.com/new/note-manager' }] : [],
    sendMessage, reload,
  } });
  await expect(findPublishedNote(task)).rejects.toThrow('账号不一致');
  expect(reload).not.toHaveBeenCalled();
});
it('活动页是笔记管理时优先核对后台，不扫描无关旧作品页', async () => {
  const sendMessage = vi.fn(async () => ({result:{requestId:task.requestId,loggedAccountId:task.expectedAccountId,sourceAccountId:task.expectedAccountId,title:task.title,url}}));
  stubChrome({ tabs: { query: async (query: any) => query.active ? [{id:1,url:'https://creator.xiaohongshu.com/new/note-manager?source=official'}] : [{id:2,url}], sendMessage } });
  await expect(findPublishedNote(task)).resolves.toMatchObject({url});
  expect(sendMessage).toHaveBeenCalledWith(1,expect.anything());
  expect(sendMessage).toHaveBeenCalledTimes(1);
});
it('详情页连接失败与身份标题未识别分别反馈', async () => {
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{id:1,url},{id:2,url},{id:3,url}], sendMessage: async (id: number) => {
    if (id === 1) throw new Error('Receiving end does not exist');
    if (id === 2) return {error:'无法识别身份'};
    return {result:{}};
  } } });
  await expect(findPublishedNote(task)).rejects.toThrow('页面未连接 1 个，作者/登录身份/标题未识别 1 个，与所选账号或标题不符 1 个');
});
it('任务声明要带回原始标题时，标题不一致不再算作不匹配', async () => {
  // 手动重发改过标题时，读取现场要靠这条把作品带回来给用户确认(2026-09-23)。
  const readBack = { requestId: 'r', loggedAccountId: 'a'.repeat(24), sourceAccountId: 'a'.repeat(24), title: '改过的标题', url };
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{id:1,url}], sendMessage: async () => ({ result: readBack }) } });
  await expect(findPublishedNote(task)).rejects.toThrow('与所选账号或标题不符 1 个');
  expect((await findPublishedNote({ ...task, tolerateTitleMismatch: true })).title).toBe('改过的标题');
});

/**
 * 2026-09-23 实机:重载插件之后点「关联本次重新发布」,只看到「页面未连接 2 个」。
 *
 * content script **不会追加到重载之前已经打开的标签页**里,必须刷新那一页才有脚本 ——
 * 而这条读取路**只扫已打开的页面**(自动发布/核对会自己导航过去,不受影响),所以它最容易
 * 撞上这个坑,而 dogfooding 期每改一次插件都要重载一次。文案得把「刷新那几页」说出来。
 */
it('知乎的候选页面全都联系不上时，提示刷新（重载插件后的旧标签页）', async () => {
  const zhihuTask = { requestId: 'r', channel: 'zhihu' as const, expectedAccountId: 'someone', title: '标题' };
  stubChrome({ tabs: {
    query: async (query: any) => query.active ? [] : [
      { id: 1, url: 'https://www.zhihu.com/creator/manage/creation/all?type=article' },
      { id: 2, url: 'https://www.zhihu.com/creator/manage/creation/all?type=article' },
    ],
    sendMessage: async () => { throw new Error('Receiving end does not exist'); },
  } });
  await expect(findPublishedNote(zhihuTask)).rejects.toThrow('请刷新（F5）它们再试');
});

/** 只有**全都**联系不上才说「刷新」—— 部分连不上是另一回事,别乱支招 */
it('部分页面能连上时不提「重载插件」那句', async () => {
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 1, url }, { id: 2, url }], sendMessage: async (id: number) => {
    if (id === 1) throw new Error('Receiving end does not exist');
    return { error: '无法识别身份' };
  } } });
  await expect(findPublishedNote(task)).rejects.not.toThrow('请刷新（F5）');
});

it('重发读取排除已标记删除的旧作品页，只读取新作品', async () => {
  const oldId = 'b'.repeat(24), newId = 'c'.repeat(24);
  const oldUrl = `https://www.xiaohongshu.com/explore/${oldId}`, newUrl = `https://www.xiaohongshu.com/explore/${newId}`;
  const sendMessage = vi.fn(async (id: number) => ({ result: { requestId: task.requestId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, title: task.title, url: id === 1 ? oldUrl : newUrl } }));
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 1, url: oldUrl }, { id: 2, url: newUrl }], sendMessage } });
  await expect(findPublishedNote({ ...task, excludedNoteIds: [oldId] })).resolves.toMatchObject({ url: newUrl });
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledWith(2, expect.anything());
});
it('带 expectedNoteId 时按作品 ID 选页面,标题陈旧也照样读到', async () => {
  const noteId = 'b'.repeat(24), noteUrl = `https://www.xiaohongshu.com/explore/${noteId}`;
  const sendMessage = vi.fn(async () => ({ result: { requestId: task.requestId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, title: '当初发出去的标题', url: noteUrl } }));
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 1, url: noteUrl }], sendMessage, reload: vi.fn(async () => {}), get: async () => ({ status: 'complete' }) } });
  // task.title 是**改过之后**的文案标题,和页面上那篇已发布作品对不上 —— 但身份由作品 ID 认定
  await expect(findPublishedNote({ ...task, title: '改过之后的标题', expectedNoteId: noteId })).resolves.toMatchObject({ url: noteUrl });
  expect(sendMessage).toHaveBeenCalledTimes(1);
});
// expectedNoteId 是**优先项,不是门槛**:手动重发之后要读的往往是**另一篇**新作品,
// 把范围锁死在登记过的那一篇上会让那条路根本读不到。挑不到就退回全部候选,
// 读到的到底是不是同一篇由读取现场交用户确认。
it('带 expectedNoteId 但那一篇没打开 → 退回其他候选,不再硬拒', async () => {
  const other = `https://www.xiaohongshu.com/explore/${'c'.repeat(24)}`;
  const sendMessage = vi.fn(async () => ({ result: { requestId: task.requestId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, title: '标题', url: other } }));
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 1, url: other }], sendMessage, reload: vi.fn(async () => {}), get: async () => ({ status: 'complete' }) } });
  await expect(findPublishedNote({ ...task, expectedNoteId: 'd'.repeat(24) })).resolves.toMatchObject({ url: other });
  expect(sendMessage).toHaveBeenCalledTimes(1);
});
it('只打开上一次已删除记录时提示打开本次重新发布的详情页', async () => {
  const oldId = 'b'.repeat(24), oldUrl = `https://www.xiaohongshu.com/explore/${oldId}`;
  const sendMessage = vi.fn();
  stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 1, url: oldUrl }], sendMessage } });
  await expect(findPublishedNote({ ...task, excludedNoteIds: [oldId] })).rejects.toThrow('同一任务上一次已删除的发布记录');
  expect(sendMessage).not.toHaveBeenCalled();
});

/**
 * 知乎:作品读的是**创作中心的内容管理列表页**,一个标签页承载全部作品。
 *
 * 这份表原先只写了小红书 —— `chrome.tabs.query` 与 ID 解析都写死,于是知乎这条路
 * **在选页这一步就断了**:创作中心页永远选不中,报出来的却是「请打开刚发布的作品
 * 详情页」,而那个页面在知乎上根本不存在(`zhuanlan.zhihu.com/p/<id>` 被风控挡 40362)。
 * 内容脚本那侧早就实现了知乎分支,一直够不着。
 */
describe('知乎:从创作中心的列表页读', () => {
  const listUrl = 'https://www.zhihu.com/creator/manage/creation/all?type=article';
  const articleUrl = 'https://zhuanlan.zhihu.com/p/2086030032510755609';
  const slug = '77-83-6-35-27';
  const zhihuTask = { requestId: 'r-z', channel: 'zhihu' as const, expectedAccountId: slug, title: '测试文章' };
  const evidence = { requestId: zhihuTask.requestId, loggedAccountId: slug, sourceAccountId: slug, title: '测试文章', url: articleUrl };

  it('列表页开着就能读到 —— 不再要求它是小红书地址', async () => {
    const sendMessage = vi.fn(async () => ({ result: evidence }));
    stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 7, url: listUrl }], sendMessage } });
    await expect(findPublishedNote(zhihuTask)).resolves.toMatchObject({ url: articleUrl });
    expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ type: 'READ_PUBLISHED_NOTE' }));
  });

  it('没有打开列表页 → 让用户去开创作中心,而不是去找一个不存在的「作品详情页」', async () => {
    const sendMessage = vi.fn();
    stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [], sendMessage } });
    const error = await findPublishedNote(zhihuTask).catch(e => String(e));
    expect(error).toContain('创作中心的内容管理');
    expect(error).not.toContain('作品详情页');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('知乎的创作中心页不会被当成「创作者后台」拦下 —— 那正是要读的页', async () => {
    const sendMessage = vi.fn(async () => ({ result: evidence }));
    // 活动页就是创作中心;小红书那条守卫若对它生效,这里会直接抛
    stubChrome({ tabs: { query: async (query: any) => query.active ? [{ id: 7, url: listUrl }] : [{ id: 7, url: listUrl }], sendMessage } });
    await expect(findPublishedNote(zhihuTask)).resolves.toMatchObject({ url: articleUrl });
  });

  it('带 expectedNoteId 时仍然选列表页 —— 列表页给不出单一作品 ID,按它筛会一篇都不剩', async () => {
    const sendMessage = vi.fn(async () => ({ result: evidence }));
    stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 7, url: listUrl }], sendMessage, reload: vi.fn(async () => {}), get: async () => ({ status: 'complete' }) } });
    await expect(findPublishedNote({ ...zhihuTask, expectedNoteId: '2086030032510755609' })).resolves.toMatchObject({ url: articleUrl });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('只有 www.zhihu.com 的创作中心算数,发布页与详情页都不算', async () => {
    const sendMessage = vi.fn();
    for (const notList of ['https://zhuanlan.zhihu.com/write', 'https://zhuanlan.zhihu.com/p/2086030032510755609', 'https://www.zhihu.com/question/123/answer/456']) {
      stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 7, url: notList }], sendMessage } });
      await expect(findPublishedNote(zhihuTask), notList).rejects.toThrow('创作中心的内容管理');
    }
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('页面连上了但读不出时,把内容脚本给的原因带出来 —— 只数个数等于让人回去猜', async () => {
    // 2026-09-23 实机:核对知乎作品时只看到「登录身份或标题未识别 1 个」,而真正的原因
    // (没读到登录身份 / 列表里没有这一篇)被吞在浏览器侧 —— 两者的修法完全不同。
    const sendMessage = vi.fn(async () => ({ error: '尚未读取到知乎登录身份；请确认已登录、刷新本页后重试' }));
    stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 7, url: listUrl }], sendMessage } });
    const error = await findPublishedNote(zhihuTask).catch(e => String(e));
    expect(error).toContain('未读取到可登记作品');
    expect(error).toContain('尚未读取到知乎登录身份');
  });

  /**
   * 2026-09-24 真机:身份过期时核对失败,手动刷新创作中心页之后**立刻通过**。
   * 这条兜底把那一步自动化 —— 页面开着超过 180 秒,观察到的登录身份就作废了,
   * 而页面不会自己再发一次 `/api/v4/me`。
   */
  it('身份过期时刷新那一页再读,不把可自愈的失败直接丢给用户', async () => {
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ error: '尚未读取到知乎登录身份；请确认已登录、刷新本页后重试' })
      .mockResolvedValue({ result: evidence });
    const reload = vi.fn(async () => {});
    stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 7, url: listUrl }], sendMessage, reload, get: async () => ({ id: 7, status: 'complete' }) } });
    await expect(findPublishedNote(zhihuTask)).resolves.toMatchObject({ url: articleUrl });
    expect(reload).toHaveBeenCalledWith(7);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('刷新后仍读不到身份,就把原因原样报出去 —— 兜底不该把真问题盖掉', async () => {
    const sendMessage = vi.fn(async () => ({ error: '尚未读取到知乎登录身份；请确认已登录、刷新本页后重试' }));
    const reload = vi.fn(async () => {});
    stubChrome({ tabs: { query: async (query: any) => query.active ? [] : [{ id: 7, url: listUrl }], sendMessage, reload, get: async () => ({ id: 7, status: 'complete' }) } });
    const error = await findPublishedNote(zhihuTask).catch(e => String(e));
    expect(error).toContain('尚未读取到知乎登录身份');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

 it('已登记知乎文章核对刷新列表，删除前的缓存不能作为成功证据', async () => {
   let stale = true;
   const reload = vi.fn(async () => { stale = false; });
   const sendMessage = vi.fn(async () => stale
     ? { result: { requestId: 'r', loggedAccountId: 'someone', sourceAccountId: 'someone', title: '试', url: 'https://zhuanlan.zhihu.com/p/2091505476714369252' } }
     : { error: '这条已登记的文章不在你的创作中心列表里。请确认它没有被删除' });
   stubChrome({ tabs: { query: async (q: any) => q.active ? [] : [{ id: 7, url: 'https://www.zhihu.com/creator/manage/creation/all?type=article' }], reload, get: async () => ({ status: 'complete' }), sendMessage } });
   await expect(findPublishedNote({ requestId: 'r', channel: 'zhihu', expectedAccountId: 'someone', title: '试', expectedNoteId: '2091505476714369252' })).rejects.toThrow('不在你的创作中心列表');
   expect(reload).toHaveBeenCalledWith(7, { bypassCache: true });
   expect(sendMessage).toHaveBeenCalledTimes(1);
 });
 it('刷新失败不能读取旧列表并宣称核对成功', async () => {
   const sendMessage = vi.fn();
   stubChrome({ tabs: { query: async (q: any) => q.active ? [] : [{ id: 7, url: 'https://www.zhihu.com/creator/manage/creation/all?type=article' }], reload: async () => { throw new Error('标签已关闭'); }, sendMessage } });
   await expect(findPublishedNote({ requestId: 'r', channel: 'zhihu', expectedAccountId: 'someone', title: '试', expectedNoteId: '2091505476714369252' })).rejects.toThrow('刷新失败，本次未核实');
   expect(sendMessage).not.toHaveBeenCalled();
 });
