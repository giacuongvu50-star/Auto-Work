import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('./apiClient', () => ({ apiBaseUrl: () => 'https://api.example.com', getApiToken: () => 'test-token' }));
vi.mock('./apiTransport', () => ({ validateApiBaseUrl: (value: string) => value }));
import { publishPoint, runEmbeddedVision, type EmbeddedPage } from './embeddedBrowserVision';
function fixture(scale = 1) {
  let pixels = 'stable';
  const screenshot = () => { const snapshot = pixels; return { isEmpty: () => false, getSize: () => ({ width: Math.round(800 * scale), height: Math.round(600 * scale) }), resize() { return this; }, toJPEG: () => Buffer.from('image'), crop: () => ({ toBitmap: () => Buffer.from(snapshot) }) }; };
  const wc = { getURL: () => 'https://zhuanlan.zhihu.com/write', capturePage: vi.fn(async () => screenshot()), sendInputEvent: vi.fn(), selectAll: vi.fn(), insertText: vi.fn() };
  const page = { contents: wc, signal: new AbortController().signal, check: vi.fn(async () => {}), bounds: () => ({ x: 0, y: 0, width: 800, height: 600 }), revision: () => 0, progress: vi.fn(), input: async (f: () => void) => f() } as unknown as EmbeddedPage;
  return { page, wc, change: () => { pixels = 'changed'; } };
}
function planner(action: unknown) { vi.stubGlobal('fetch', vi.fn(async (_url, options) => ({ ok: true, json: async () => ({ result: { frame: JSON.parse(options.body).frame, action } }) }))); }
beforeEach(() => vi.unstubAllGlobals());
it.each([{kind:'click',x:.5,y:.5,label:'发送评论'},{kind:'type',x:.5,y:.5,field:'body',label:'评论输入框'},{kind:'click',x:.5,y:.5,label:'打开私信'}])('comment observation rejects mutations %j',async action=>{
  const {page,wc}=fixture();planner(action);
  await expect(runEmbeddedVision(page,{mode:'edit',fields:{body:'不应输入'},goal:'读取评论',verify:async()=>{},observation:{accept:()=>true}})).rejects.toThrow('评论观察');expect(wc.sendInputEvent).not.toHaveBeenCalled();
});
it('collects another screenshot after a read-only scroll without entering text',async()=>{
  const {page,wc}=fixture();planner({kind:'done',data:{items:[],end:false,empty:false}});
  const accept=vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  await runEmbeddedVision(page,{mode:'edit',fields:{},goal:'读取评论',verify:async()=>{},observation:{accept}});
  expect(accept).toHaveBeenCalledTimes(2);expect(wc.sendInputEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({type:'mouseWheel'}));expect(wc.insertText).not.toHaveBeenCalled();
});
it('reobserves an empty comment panel after rejecting a composer click without executing it', async () => {
  const { page, wc } = fixture();
  const actions = [{ kind: 'click', x: .5, y: .5, label: '添加评论' }, { kind: 'done', data: { items: [], end: true, empty: true } }];
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => ({ ok: true, json: async () => ({ result: { frame: JSON.parse(options.body).frame, action: actions.shift() } }) })));
  const accept = vi.fn(() => true);
  await runEmbeddedVision(page, { mode: 'edit', fields: {}, goal: '读取评论', verify: async () => {}, observation: { accept } });
  expect(accept).toHaveBeenCalledExactlyOnceWith({ items: [], end: true, empty: true });
  expect(wc.sendInputEvent).not.toHaveBeenCalled();
  expect(wc.insertText).not.toHaveBeenCalled();
});
it('returns screenshot data without clicking in read mode', async () => {
  const { page, wc } = fixture(); planner({ kind: 'done', data: { views: '0' } });
  expect(await runEmbeddedVision(page, { mode: 'read', fields: {}, goal: '读取', verify: async () => {} })).toEqual({ views: '0' });
  expect(wc.sendInputEvent).not.toHaveBeenCalled();
});
it('rejects model clicks in read mode', async () => {
  const { page, wc } = fixture(); planner({ kind: 'click', x: .5, y: .5, label: '阅读' });
  await expect(runEmbeddedVision(page, { mode: 'read', fields: {}, goal: '读取', verify: async () => {} })).rejects.toThrow('只读');
  expect(wc.sendInputEvent).not.toHaveBeenCalled();
});
it('requires a saved permission before the single final click', async () => {
  const { page, wc } = fixture(); planner({ kind: 'done', data: { ready: true, x: .5, y: .5, label: '发布' } });
  const commit = vi.fn(async () => { expect(wc.sendInputEvent).not.toHaveBeenCalled(); return { x: .5, y: .5 }; });
  await runEmbeddedVision(page, { mode: 'read', fields: {}, goal: '核对', verify: async () => {}, commit });
  expect(commit).toHaveBeenCalledOnce(); expect(wc.sendInputEvent).toHaveBeenCalledTimes(2);
});
it('never clicks when permission fails', async () => {
  const { page, wc } = fixture(); planner({ kind: 'done', data: { ready: true, x: .5, y: .5, label: '发布' } });
  await expect(runEmbeddedVision(page, { mode: 'read', fields: {}, goal: '核对', verify: async () => {}, commit: async () => { throw Error('回执丢失'); } })).rejects.toThrow('回执');
  expect(wc.sendInputEvent).not.toHaveBeenCalled();
});
it('never clicks or requests permission twice if the page changes during permission', async () => {
  const { page, wc, change } = fixture(); planner({ kind: 'done', data: { ready: true, x: .5, y: .5, label: '发布' } });
  const commit = vi.fn(async () => { change(); return { x: .5, y: .5 }; });
  await expect(runEmbeddedVision(page, { mode: 'read', fields: {}, goal: '核对', verify: async () => {}, commit })).rejects.toThrow('页面变化');
  expect(commit).toHaveBeenCalledOnce(); expect(wc.sendInputEvent).not.toHaveBeenCalled();
});
it('drops decisions after takeover', async () => {
  const { page, wc } = fixture(); let stopped = false;
  page.check = async () => { if (stopped) throw Error('已接管'); };
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => { stopped = true; return { ok: true, json: async () => ({ result: { frame: JSON.parse(options.body).frame, action: { kind: 'click', x: .5, y: .5, label: '标题' } } }) }; }));
  await expect(runEmbeddedVision(page, { mode: 'edit', fields: {}, goal: '填写', verify: async () => {} })).rejects.toThrow('接管');
  expect(wc.sendInputEvent).not.toHaveBeenCalled();
});
it.each([NaN, 0, 1, -1, '0.5'])('rejects invalid final coordinate %s', x => {
  expect(() => publishPoint({ ready: true, x, y: .5, label: '发布' })).toThrow();
});

it.each([1.25,1.5,2])('scaled screenshots use viewport coordinates and native Unicode input at %sx',async scale=>{
 const {page,wc}=fixture(scale);
 const actions=[{kind:'type',x:.25,y:.5,label:'标题',field:'title'},{kind:'done',data:{ready:true}}];
 vi.stubGlobal('fetch',vi.fn(async(_url,options)=>({ok:true,json:async()=>({result:{frame:JSON.parse(options.body).frame,action:actions.shift()}})})));
 await runEmbeddedVision(page,{mode:'edit',fields:{title:'钳多多 Windows 小剧场'},goal:'填写标题',verify:async()=>{}});
 expect(wc.sendInputEvent).toHaveBeenNthCalledWith(1,{type:'mouseDown',x:200,y:300,button:'left',clickCount:1});
 expect(wc.selectAll).toHaveBeenCalledOnce();expect(wc.insertText).toHaveBeenCalledExactlyOnceWith('钳多多 Windows 小剧场');
});

it.each(['/private/task/image.png', String.raw`C:\Users\测试 用户\图片\封面 01.png`])('uploads the named task file through the chooser: %s', async filePath => {
  const { page, wc } = fixture();
  let chooser: ((event: unknown, method: string, params: unknown) => void) | undefined;
  const debuggerApi = {
    attach: vi.fn(), detach: vi.fn(), isAttached: vi.fn().mockReturnValueOnce(false).mockReturnValue(true),
    on: vi.fn((_name, callback) => { chooser = callback; }), removeListener: vi.fn(), sendCommand: vi.fn(async () => {}),
  };
  Object.assign(wc, { debugger: debuggerApi });
  wc.sendInputEvent.mockImplementation(event => {
    if (event.type === 'mouseUp') chooser?.({}, 'Page.fileChooserOpened', { backendNodeId: 42 });
  });
  const actions = [{ kind: 'upload', files: ['media-0.png'], label: '上传图片', x: .5, y: .4 }, { kind: 'done', data: { ready: true } }];
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
    const request = JSON.parse(options.body);
    expect(request.files).toEqual(['media-0.png']);
    expect(options.body).not.toContain(JSON.stringify(filePath).slice(1, -1));
    return { ok: true, json: async () => ({ result: { frame: request.frame, action: actions.shift() } }) };
  }));
  await expect(runEmbeddedVision(page, { mode: 'edit', fields: {}, files: { 'media-0.png': filePath },
    goal: '上传图片', verify: async () => {} })).resolves.toEqual({ ready: true });
  expect(debuggerApi.sendCommand).toHaveBeenCalledWith('DOM.setFileInputFiles', { backendNodeId: 42, files: [filePath] });
  expect(debuggerApi.detach).toHaveBeenCalledOnce();
});
it('refuses an early completion when the required file has not been uploaded', async () => {
  const { page } = fixture();
  planner({ kind: 'done', data: { ready: true } });
  await expect(runEmbeddedVision(page, { mode: 'edit', fields: {}, files: { 'media.png': '/private/task/image.png' },
    goal: '上传', verify: async () => {} })).rejects.toThrow('尚未上传');
});
