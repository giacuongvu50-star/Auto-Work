import { expect, it, vi } from 'vitest';
vi.mock('../browserWorkspace', () => ({ activeBrowserWorkspace: vi.fn() }));
vi.mock('../apiClient', () => ({ apiV1: {getContextKey: () => 'session-test'} }));
vi.mock('../embeddedBrowserVision', async importOriginal => ({ ...await importOriginal<typeof import('../embeddedBrowserVision')>(), runEmbeddedVision: vi.fn() }));
import { articleLinks, matchingArticle, screenshotMetrics, EmbeddedBrowserTasks } from './embeddedZhihu';
import { activeBrowserWorkspace } from '../browserWorkspace';
import { runEmbeddedVision } from '../embeddedBrowserVision';
const links = [{ url: 'https://zhuanlan.zhihu.com/p/123456789', text: '文章 目标文章 发布于 5 分钟前' }, { url: 'https://zhuanlan.zhihu.com/p/123456789', text: '正文摘录不是标题' }];
it('binds the title header to the exact canonical article, excluding excerpt links', () => {
  expect(articleLinks(links)).toEqual([{ id: '123456789', title: '目标文章', url: 'https://zhuanlan.zhihu.com/p/123456789' }]);
  expect(matchingArticle(links, '目标文章', '123456789').id).toBe('123456789');
});
it('rejects wrong IDs and same-title different articles', () => {
  expect(() => matchingArticle(links, '目标文章', '999999999')).toThrow();
  expect(() => matchingArticle([...links, { ...links[0], url: 'https://zhuanlan.zhihu.com/p/999999999' }], '目标文章', '123456789')).toThrow();
});
it('preserves missing metrics rather than replacing them with zero', () => {
  const result = screenshotMetrics({ title: '目标文章', views: '1.2万', likes: '0', comments: null, favorites: null }, '目标文章');
  expect(result.views?.value).toBe(12000); expect(result.likes.value).toBe(0); expect(result.comments.value).toBeNull();
});
it.each([{ title: '其他文章', views: '1', likes: '0', comments: '0', favorites: '0' }, { title: '目标文章', views: 1, likes: '0', comments: '0', favorites: '0' }, { title: '目标文章', views: '1', likes: '0', comments: '0' }])('rejects mismatched or invented metric data', data => expect(() => screenshotMetrics(data, '目标文章')).toThrow());

function collectionFixture(logged = 'test-user') {
  const page = { progress: vi.fn(), check: vi.fn(async () => {}), signal: new AbortController().signal, contents: {
    getURL: () => 'https://www.zhihu.com/creator/manage/creation/all?type=article', loadURL: vi.fn(async()=>{}),
    session: { fetch: vi.fn(async () => ({ ok: true, json: async () => ({ url_token: logged }) })) },
    executeJavaScript: vi.fn(async () => links),
  } };
  const task = { protocolVersion: '1.0', taskId: 't', profileId: 'p', accountId: 'a', publishRecordId: 'r', platform: 'zhihu', expectedAccountId: 'test-user', noteId: '123456789', url: 'https://zhuanlan.zhihu.com/p/123456789', title: '旧标题' };
  const receive = vi.fn(async (_message: any) => {});
  vi.mocked(activeBrowserWorkspace).mockResolvedValue({ profileId: 'p', task: vi.fn(async (_url, _account, _signal, work) => work(page)) } as any);
  vi.mocked(runEmbeddedVision).mockReset();
  vi.mocked(runEmbeddedVision).mockResolvedValue({ title: '目标文章', views: '1', likes: '0', comments: null, favorites: '0' });
  return { page, task, receive, executor: new EmbeddedBrowserTasks(async () => {}, receive) };
}
it('returns screenshot metrics through the formal collection protocol using the current linked title', async () => {
  const { executor, task, receive } = collectionFixture();
  executor.send({ type: 'START_TASK', task });
  await vi.waitFor(() => expect(receive).toHaveBeenCalled());
  expect(receive.mock.calls[0][0]).toMatchObject({ type: 'DATA_BATCH', batch: { profileId: 'p', accountId: 'a', publishRecordId: 'r', noteId: '123456789', title: '目标文章', metrics: { views: { value: 1 }, comments: { value: null } } } });
});
it('refuses a different logged-in account before reading any screenshot metrics', async () => {
  const { executor, task, receive } = collectionFixture('other-account');
  executor.send({ type: 'START_TASK', task });
  await vi.waitFor(() => expect(receive).toHaveBeenCalled());
  expect(receive.mock.calls[0][0]).toMatchObject({ type: 'TASK_ERROR', taskId: 't' });
  expect(receive.mock.calls[0][0].error).toContain('账号不一致');
  expect(runEmbeddedVision).not.toHaveBeenCalled();
});
it('refuses a switched workspace before opening a native task', async () => {
  const { executor, task, receive } = collectionFixture();
  const work = vi.fn(); vi.mocked(activeBrowserWorkspace).mockResolvedValue({ profileId: 'other', task: work } as any);
  executor.send({ type: 'START_TASK', task });
  await vi.waitFor(() => expect(receive).toHaveBeenCalled());
  expect(receive.mock.calls[0][0].error).toContain('档案已变化'); expect(work).not.toHaveBeenCalled();
});

it('reuses the collection page and refreshes once only when metrics are unchanged',async()=>{
 const {executor,task,receive,page}=collectionFixture();
 executor.send({type:'START_TASK',task});await vi.waitFor(()=>expect(receive).toHaveBeenCalledTimes(1));
 expect(page.contents.loadURL).not.toHaveBeenCalled();
 executor.send({type:'START_TASK',task:{...task,taskId:'t2'}});
 await vi.waitFor(()=>expect(receive).toHaveBeenCalledTimes(2),{timeout:4000});
 expect(page.contents.loadURL).toHaveBeenCalledTimes(1);expect(runEmbeddedVision).toHaveBeenCalledTimes(3);
 const workspace=await activeBrowserWorkspace();expect(workspace.task).toHaveBeenLastCalledWith(expect.any(String),'a',expect.any(AbortSignal),expect.any(Function),{reuse:true});
});
it('changed metrics do not trigger an extra reload',async()=>{
 const {executor,task,receive,page}=collectionFixture();
 executor.send({type:'START_TASK',task});await vi.waitFor(()=>expect(receive).toHaveBeenCalledTimes(1));
 vi.mocked(runEmbeddedVision).mockResolvedValue({title:'目标文章',views:'2',likes:'0',comments:null,favorites:'0'});
 executor.send({type:'START_TASK',task:{...task,taskId:'t2'}});await vi.waitFor(()=>expect(receive).toHaveBeenCalledTimes(2));
 expect(page.contents.loadURL).not.toHaveBeenCalled();
});

it.each([
  ['xiaohongshu', 'a'.repeat(24), { code: 0, data: { userID: 'a'.repeat(24) } }, 'https://creator.xiaohongshu.com/publish/publish'],
  ['douyin', 'MS4wLjABAAAA12345678901234567890', { status_code: 0, user: { sec_uid: 'MS4wLjABAAAA12345678901234567890' } }, 'https://creator.douyin.com/creator-micro/content/upload'],
  ['bilibili', '12345', { code: 0, data: { isLogin: true, mid: 12345 } }, 'https://member.bilibili.com/platform/upload/video/frame'],
] as const)('prepares %s in the account workspace and leaves manual submission to the user', async (channel, expectedAccountId, identity, editor) => {
  const { apiV1 } = await import('../apiClient');
  Object.assign(apiV1, { extensionPublish: vi.fn(async () => ({ job: {
    profileId: 'p', accountId: 'a', channel, payload: { extension: { executionId: 'exec' } },
  } })) });
  const page = { check: vi.fn(async () => {}), signal: new AbortController().signal, contents: {
    getURL: () => editor, session: { fetch: vi.fn(async () => ({ ok: true, json: async () => identity })) },
  } };
  const task = vi.fn(async (_url, _account, _signal, work) => work(page));
  vi.mocked(activeBrowserWorkspace).mockResolvedValue({ profileId: 'p', task } as any);
  vi.mocked(runEmbeddedVision).mockReset().mockResolvedValueOnce({ ready: true }).mockResolvedValueOnce({ ready: true, label: '发布', x: .5, y: .4 });
  const phases: string[] = [];
  const executor = new EmbeddedBrowserTasks(async (raw: any) => {
    if (raw.phase) phases.push(raw.phase);
    executor.send({ type: 'PUBLISH_REPLY', id: raw.id, result: raw.op === 'visual-files' ? { files: { 'media-0.png': '/test/file.png' } } : { submittedAt: 123 } });
  }, async () => {});
  executor.send({ type: 'PUBLISH_START', command: { channel, expectedAccountId, jobId: 'job', executionId: 'exec', manualSubmit: true, images: [{}], title: '标题', body: '正文' } });
  await vi.waitFor(() => expect(executor.busy()).toBe(false));
  expect(phases).toEqual(['uploading', 'submitting', 'unknown']);
  expect(task.mock.calls[0].slice(0, 2)).toEqual([editor, 'a']);
  expect(vi.mocked(runEmbeddedVision).mock.calls.map(([, request]) => [request.mode, !!request.commit])).toEqual([['edit', false], ['read', false]]);
});
