import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
const env = vi.hoisted(() => ({ profile: 'p1', accounts: [] as any[], views: [] as any[], permissions: vi.fn(), check: vi.fn(), sessionOn: vi.fn(), token: '' }));
vi.mock('electron', () => ({
  BrowserWindow: {},
  session: { fromPartition: () => ({ setPermissionRequestHandler: env.permissions, setPermissionCheckHandler: env.check, on: env.sessionOn }) },
  WebContentsView: class {
    visible = false; bounds = {}; options: any; webContents: any;
    constructor(options: any) {
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        isDestroyed: (): boolean => false, close: vi.fn(), getURL: () => 'https://example.com/',
        getTitle: () => 'Example', isLoading: () => false,
        navigationHistory: { canGoBack: () => false, canGoForward: () => false },
        capturePage: vi.fn(async () => ({ isEmpty: () => false, getSize: () => ({ width: 800, height: 650 }), resize() { return this; }, toJPEG: () => Buffer.from('image') })),
        sendInputEvent: vi.fn(), stop: vi.fn(),
        setZoomFactor: vi.fn(), executeJavaScript: vi.fn(async () => 1200),
        setWindowOpenHandler: vi.fn(), loadURL: vi.fn(async () => {}),
      });
      env.views.push(this);
    }
    setBounds(bounds: any) { this.bounds = bounds; }
    getBounds() { return this.bounds; }
    setVisible(visible: boolean) { this.visible = visible; }
  },
}));
vi.mock('./repo', () => ({ getActiveProfile: async () => ({ id: env.profile }), listMediaAccounts: async () => env.accounts }));
vi.mock('./ipcSecurity', () => ({ secureHandle: vi.fn() }));
vi.mock('./apiClient', () => ({ apiBaseUrl: () => 'https://api.example.com', getApiToken: () => env.token }));
vi.mock('./apiTransport', () => ({ validateApiBaseUrl: () => 'https://api.example.com' }));
import { BrowserWorkspace } from './browserWorkspace';
import { browserWorkspaceAddress, browserWorkspaceBounds, browserWorkspacePartition, browserWorkspaceUrl } from './browserWorkspacePolicy';
function host() {
  return Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { send: vi.fn() }),
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    isDestroyed: (): boolean => false, getContentSize: () => [1200, 800],
  });
}
beforeEach(() => { vi.unstubAllGlobals(); env.token = ''; env.profile = 'p1'; env.accounts = []; env.views = []; });
describe('embedded browser lifecycle', () => {
  it('fits native page width and rejects out-of-range zoom without changing it', async () => {
    const browser = new BrowserWorkspace(host() as any, 'p1');
    browser.setBounds({ x: 0, y: 0, width: 800, height: 650 }, true);
    await browser.open('example.com', null);
    expect(env.views[0].webContents.setZoomFactor).toHaveBeenLastCalledWith(.8);
    await browser.command({ kind: 'zoom', factor: 'fit' });
    expect(browser.state().tabs[0].zoom).toBe(.66);
    await browser.command({ kind: 'zoom', factor: 1 });
    expect(env.views[0].webContents.setZoomFactor).toHaveBeenLastCalledWith(1);
    await expect(browser.command({ kind: 'zoom', factor: 2 })).rejects.toThrow('50%');
    expect(browser.state().tabs[0].zoom).toBe(1); browser.dispose();
  });
  it('opens formal work in the selected account session and aborts on human takeover', async () => {
    env.accounts = [{ id: 'a', profileId: 'p1' }];
    const win = host(), browser = new BrowserWorkspace(win as any, 'p1');
    browser.setBounds({ x: 0, y: 0, width: 800, height: 650 }, true);
    let page: any, finish!: () => void;
    const pending = browser.task('https://www.zhihu.com/creator', 'a', new AbortController().signal, async p => {
      page = p; await new Promise<void>(resolve => { finish = resolve; }); await p.check();
    });
    await vi.waitFor(() => expect(page).toBeDefined());
    expect(win.webContents.send).toHaveBeenCalledWith('browser-workspace:reveal', { profileId: 'p1' });
    expect(env.views[0].options.webPreferences.partition).toBe(browserWorkspacePartition('p1', 'a'));
    browser.takeover(); finish();
    await expect(pending).rejects.toThrow('暂停');
    expect(page.signal.aborted).toBe(true); browser.dispose();
  });
  it('rejects a task cancelled before opening without executing the worker', async () => {
    env.accounts = [{ id: 'a', profileId: 'p1' }];
    const browser = new BrowserWorkspace(host() as any, 'p1');
    browser.setBounds({ x: 0, y: 0, width: 800, height: 650 }, true);
    const controller = new AbortController(); controller.abort(); const work = vi.fn();
    await expect(browser.task('https://www.zhihu.com/creator', 'a', controller.signal, work)).rejects.toThrow('暂停');
    expect(work).not.toHaveBeenCalled(); browser.dispose();
  });
  it('uses an isolated sandboxed native page with no app preload', async () => {
    const win = host(), browser = new BrowserWorkspace(win as any, 'p1');
    browser.setBounds({ x: 400, y: 100, width: 800, height: 650 }, true);
    await browser.open('example.com', null);
    expect(env.views[0].options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
    expect(env.views[0].options.webPreferences.preload).toBeUndefined();
    expect(env.views[0].visible).toBe(true);
    expect(browser.state().profileId).toBe('p1');
    browser.dispose();
  });
  it('keeps only selected tab visible and closes native contents', async () => {
    const browser = new BrowserWorkspace(host() as any, 'p1');
    browser.setBounds({ x: 400, y: 100, width: 800, height: 650 }, true);
    await browser.open('example.com', null); await browser.open('example.org', null);
    expect(env.views.map(v => v.visible)).toEqual([false, true]);
    await browser.command({ kind: 'close', id: browser.state().activeId! });
    expect(env.views[1].webContents.close).toHaveBeenCalledOnce();
    expect(env.views[0].visible).toBe(true);
    browser.dispose();
  });
  it('drops a model response after human takeover', async () => {
    env.token = 'test-token';
    let resolveResponse!: (value: any) => void;
    const fetcher = vi.fn(() => new Promise(resolve => { resolveResponse = resolve; }));
    vi.stubGlobal('fetch', fetcher);
    const browser = new BrowserWorkspace(host() as any, 'p1');
    browser.setBounds({ x: 0, y: 0, width: 800, height: 650 }, true);
    await browser.open('example.com', null);
    env.views[0].webContents.emit('did-stop-loading');
    await browser.command({ kind: 'run', goal: '看页面', readOnly: true });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    const request = JSON.parse((fetcher.mock.calls[0] as any)[1].body);
    await browser.command({ kind: 'takeover' });
    resolveResponse({ ok: true, json: async () => ({ result: { frame: request.frame, action: { kind: 'done', data: { summary: 'stale response' } } } }) });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(browser.state().running).toBe(false);
    expect(browser.state().entries.some(entry => entry.text === 'stale response')).toBe(false);
    expect(env.views[0].webContents.sendInputEvent).not.toHaveBeenCalled();
    browser.dispose();
  });
  it('does not access destroyed window contents during close', async () => {
    const win = host(), browser = new BrowserWorkspace(win as any, 'p1');
    await browser.open('example.com', null);
    win.isDestroyed = () => true;
    Object.defineProperty(win, 'webContents', { get() { throw Error('Object has been destroyed'); } });
    expect(() => win.emit('closed')).not.toThrow();
    expect(env.views[0].webContents.close).toHaveBeenCalledOnce();
  });
  it('rejects accounts from another profile and stale profile opens', async () => {
    const browser = new BrowserWorkspace(host() as any, 'p1');
    env.accounts = [{ id: 'a', profileId: 'p2' }];
    await expect(browser.open('example.com', 'a')).rejects.toThrow('账号');
    env.profile = 'p2';
    await expect(browser.open('example.com', null)).rejects.toThrow('工作空间');
    expect(env.views).toHaveLength(0);
    browser.dispose();
  });
  it('disposes on renderer reload and cannot reopen a disposed instance', async () => {
    const win = host(), browser = new BrowserWorkspace(win as any, 'p1');
    await browser.open('example.com', null);
    win.webContents.emit('did-start-loading');
    expect(browser.isDisposed).toBe(true);
    expect(env.views[0].webContents.close).toHaveBeenCalledOnce();
    browser.dispose();
    expect(env.views[0].webContents.close).toHaveBeenCalledOnce();
    await expect(browser.open('example.com', null)).rejects.toThrow();
  });
  it('hides webpages when app hides and blocks unsafe navigation', async () => {
    const win = host(), browser = new BrowserWorkspace(win as any, 'p1');
    browser.setBounds({ x: 0, y: 0, width: 900, height: 650 }, true);
    await browser.open('example.com', null);
    const event = { preventDefault: vi.fn() };
    env.views[0].webContents.emit('will-navigate', event, 'file:///etc/passwd');
    expect(event.preventDefault).toHaveBeenCalledOnce();
    win.emit('hide'); expect(env.views[0].visible).toBe(false);
    browser.dispose();
  });
});
describe('browser boundaries', () => {
  it.each(['file:///tmp/a', 'javascript:alert(1)', 'http://example.com', 'https://user:password@example.com'])('rejects %s', url => expect(() => browserWorkspaceUrl(url)).toThrow());
  it('normalizes websites', () => expect(browserWorkspaceUrl(' example.com ')).toBe('https://example.com/'));
  it('isolates persistent sessions by profile and account', () => {
    const values = [browserWorkspacePartition('a', null), browserWorkspacePartition('b', null), browserWorkspacePartition('a', 'one'), browserWorkspacePartition('a', 'two')];
    expect(new Set(values).size).toBe(4);
    expect(values[0]).toBe(browserWorkspacePartition('a', null));
  });
  it('clamps native page to window content', () => {
    expect(browserWorkspaceBounds({ x: -10, y: 790, width: 2000, height: 500 }, 1200, 800)).toEqual({ x: 0, y: 790, width: 1200, height: 10 });
    expect(() => browserWorkspaceBounds({ x: NaN, y: 0, width: 1, height: 1 }, 1200, 800)).toThrow();
  });
});

it('idle browser layout and toolbar actions do not overwrite the completed status', async () => {
 const win=host(), browser=new BrowserWorkspace(win as any,'p1');
 const id=await browser.open('https://example.com',null);
 browser.takeover('已完成，网页由你继续操作');
 win.emit('resize'); win.emit('hide');
 await browser.command({kind:'select',id});
 await browser.command({kind:'zoom',factor:1});
 expect(browser.state().message).toBe('已完成，网页由你继续操作');
 browser.dispose();
});

it.each(['抖音','doyin','抖音 创作者中心','hello & world'])('address bar searches keywords: %s', query => {
 expect(browserWorkspaceAddress(query)).toBe('https://www.baidu.com/s?wd='+encodeURIComponent(query));
});
it.each(['example.com','www.douyin.com','https://www.douyin.com/','例子.中国'])('address bar preserves websites: %s', value => {
 expect(browserWorkspaceAddress(value)).toBe(browserWorkspaceUrl(value));
});
it.each(['javascript:alert(1)','file:///tmp/a','https://user:pass@example.com'])('search does not bypass prohibited URLs: %s', value => {
 expect(()=>browserWorkspaceAddress(value)).toThrow();
});
it('keyword searches load a real search URL when opening and navigating',async()=>{
 const browser=new BrowserWorkspace(host() as any,'p1');
 await browser.command({kind:'open',url:'抖音'});
 expect(env.views[0].webContents.loadURL).toHaveBeenLastCalledWith('https://www.baidu.com/s?wd='+encodeURIComponent('抖音'));
 await browser.command({kind:'navigate',url:'测试 搜索'});
 expect(env.views[0].webContents.loadURL).toHaveBeenLastCalledWith('https://www.baidu.com/s?wd='+encodeURIComponent('测试 搜索'));browser.dispose();
});

it('repeated reads reuse the same account tab, including at the six-tab limit',async()=>{
 env.accounts=[{id:'a',profileId:'p1'},{id:'b',profileId:'p1'}];
 const browser=new BrowserWorkspace(host() as any,'p1');browser.setBounds({x:0,y:0,width:800,height:650},true);
 const work=vi.fn(async()=>42),signal=new AbortController().signal;
 await browser.task('https://example.com/','a',signal,work,{reuse:true});
 for(let i=0;i<5;i++)await browser.open('https://example.com/'+i,null);
 await browser.task('https://example.com/','a',signal,work,{reuse:true});
 expect(env.views).toHaveLength(6);expect(env.views[0].webContents.loadURL).toHaveBeenCalledTimes(1);
 await expect(browser.task('https://example.com/','b',signal,work,{reuse:true})).rejects.toThrow('6');
 expect(work).toHaveBeenCalledTimes(2);browser.dispose();
});

it('different read targets share one owned account page, while manual navigation releases it',async()=>{
 env.accounts=[{id:'a',profileId:'p1'}];const browser=new BrowserWorkspace(host() as any,'p1');browser.setBounds({x:0,y:0,width:800,height:650},true);
 const signal=new AbortController().signal,work=async()=>{};
 await browser.task('https://example.com/one','a',signal,work,{reuse:true});
 await browser.task('https://example.com/two','a',signal,work,{reuse:true});
 expect(env.views).toHaveLength(1);expect(env.views[0].webContents.loadURL).toHaveBeenLastCalledWith('https://example.com/two');
 await browser.command({kind:'navigate',url:'https://example.org/edit'});
 await browser.task('https://example.com/three','a',signal,work,{reuse:true});
 expect(env.views).toHaveLength(2);browser.dispose();
});


it('opens Baidu once on initial display and preserves existing pages',async()=>{
 const browser=new BrowserWorkspace(host() as any,'p1');
 await Promise.all([browser.ensureHome(),browser.ensureHome()]);
 expect(env.views).toHaveLength(1);expect(env.views[0].webContents.loadURL).toHaveBeenCalledWith('https://www.baidu.com/');
 await browser.open('https://example.com/',null);await browser.ensureHome();expect(env.views).toHaveLength(2);browser.dispose();
});
it('reads product text in the sandboxed browser and reuses its owned tab',async()=>{
 const browser=new BrowserWorkspace(host() as any,'p1');
 const read=browser.readProduct('https://example.com/',new AbortController().signal);
 await vi.waitFor(()=>expect(env.views).toHaveLength(1));
 env.views[0].webContents.executeJavaScript.mockResolvedValue({text:'这是产品的真实介绍，提供任务管理、资料整理和团队协作功能，适合小型团队使用。',url:'https://example.com/',links:[{url:'https://example.com/',label:'首页'}],atEnd:true,bodyLength:50})
 .mockResolvedValueOnce({text:'载入中',url:'https://example.com/',links:[],atEnd:true,bodyLength:0});
 const result=await read;expect(result.ok).toBe(true);expect(result.sources[0].url).toBe('https://example.com/');
 expect(env.views[0].options.webPreferences.partition).toBe(browserWorkspacePartition('p1',null));
 await browser.readProduct('https://example.com/',new AbortController().signal);expect(env.views).toHaveLength(1);browser.dispose();
});
it('human takeover discards pending product page extraction',async()=>{
 const browser=new BrowserWorkspace(host() as any,'p1');const read=browser.readProduct('https://example.com/',new AbortController().signal);
 const rejected=expect(read).rejects.toThrow();
 await vi.waitFor(()=>expect(browser.state().running).toBe(true));browser.takeover();await rejected;
 expect(env.views[0].webContents.stop).toHaveBeenCalled();expect(browser.state().running).toBe(false);browser.dispose();
});

it('reads receipts in the account partition without taking focus from the editor', async () => {
  const win = host();
  const workspace = new BrowserWorkspace(win as any, 'p1');
  env.accounts = [{ id: 'a', profileId: 'p1' }];
  await workspace.open('https://creator.xiaohongshu.com/publish/publish', 'a');
  const editorId = workspace.state().activeId;
  win.webContents.send.mockClear();
  await workspace.receipt('https://creator.xiaohongshu.com/new/note-manager', 'a', new AbortController().signal, async page => {
    await page.check();
    expect(page.contents).toBe(env.views[1].webContents);
    expect(env.views[1].options.webPreferences.partition).toBe(env.views[0].options.webPreferences.partition);
  });
  expect(workspace.state().activeId).toBe(editorId);
  expect(workspace.state().tabs).toHaveLength(1);
  expect(win.webContents.send).not.toHaveBeenCalled();
  expect(env.views[1].webContents.close).toHaveBeenCalledOnce();
});
