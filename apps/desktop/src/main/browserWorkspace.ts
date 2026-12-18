import {join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import { app,BrowserWindow, WebContentsView, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { parseBrowserVisionDecision, type BrowserVisionRequest } from '@gravity/core';
import { secureHandle } from './ipcSecurity';
import { addAsset,getActiveProfile, listMediaAccounts } from './repo';
import { creatorSession, fillLocalNote, loadLocalNote } from './collection/localXhsDraft';
import { apiMode, apiBaseUrl, getApiToken } from './apiClient';
import { validateApiBaseUrl } from './apiTransport';
import { nativeViewBounds } from './windowLayout';
import { browserWorkspaceAddress, browserWorkspaceUrl, browserWorkspacePartition, browserWorkspaceBounds } from './browserWorkspacePolicy';
import { BROWSER_HOME_URL, type BrowserWorkspaceState, type WorkspaceBounds, type WorkspaceCommand, type WorkspaceTab } from '../shared/browserWorkspace';
import type { EmbeddedPage } from './embeddedBrowserVision';
import { productPageSnapshot, collectProductPage } from './research/product/productPageSnapshot';
import { researchProduct } from './research/product/productResearch';
import { isDownloadUrl, type FetchPageResult } from './fetcher';

type Tab = { readTaskUrl?: string; view: WebContentsView; state: WorkspaceTab; revision: number };
const configured = new Set<string>();

function configureWorkspaceSession(partition: string) {
  const ses = session.fromPartition(partition);
  if (!configured.has(partition)) {
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', event => event.preventDefault());
    configured.add(partition);
  }
}

export class BrowserWorkspace {
  isDisposed = false;
  private productTabId: string | null = null;
  private homeStarted = false;
  private homePromise: Promise<void> | null = null;
  private tabs = new Map<string, Tab>();
  private activeId: string | null = null;
  private bounds: WorkspaceBounds = { x: 0, y: 0, width: 0, height: 0 };
  private visible = false;
  private controller: AbortController | null = null;
  private pendingTask: AbortController | null = null;
  private injecting = false;
  private message = '打开网站，在这里一起完成任务';
  private entries: BrowserWorkspaceState['entries'] = [];
  constructor(private win: BrowserWindow, readonly profileId: string) {
    win.once('closed', () => this.dispose());
    win.webContents.once('did-start-loading', this.rendererReload);
    win.on('hide', this.hide);
    win.on('minimize', this.hide);
    win.on('resize', this.resizing);
  }
  ensureHome(): Promise<void> {
    if (this.homePromise) return this.homePromise;
    if (this.homeStarted || this.tabs.size || this.isDisposed || this.busy()) return Promise.resolve();
    this.homeStarted = true;
    this.homePromise = this.open(BROWSER_HOME_URL, null).then(() => {}).finally(() => { this.homePromise = null; });
    return this.homePromise;
  }
  busy() { return !!this.controller || !!this.pendingTask; }
  state(): BrowserWorkspaceState {
    return { profileId: this.profileId, tabs: [...this.tabs.values()].map(t => ({ ...t.state })), activeId: this.activeId,
      control: this.controller ? 'ai' : 'human', running: !!this.controller, message: this.message, entries: [...this.entries] };
  }
  private emit() { if (!this.win.isDestroyed()) this.win.webContents.send('browser-workspace:state', this.state()); }
  private add(role: 'user' | 'assistant', text: string) { this.entries = [...this.entries.slice(-79), { id: randomUUID(), role, text }]; this.emit(); }
  takeover(message = '已暂停，你可以直接操作网页') {
    this.pendingTask?.abort(); this.pendingTask = null;
    this.controller?.abort(); this.controller = null; this.message = message; this.emit();
  }
  private rendererReload = () => this.dispose();
  private hide = () => { this.visible = false; if (this.controller || this.pendingTask) this.takeover(); this.layout(); };
  private resizing = () => { if (this.busy()) this.takeover('已暂停，请重新开始任务'); this.tabs.forEach(t => t.view.setVisible(false)); };
  setBounds(bounds: WorkspaceBounds, visible: boolean) {
    const [width, height] = this.win.getContentSize();
    const next = browserWorkspaceBounds(bounds, width, height);
    if (JSON.stringify(next) !== JSON.stringify(this.bounds) && this.controller) this.takeover('已暂停，请重新开始任务');
    this.bounds = next;
    if (!visible && this.controller) this.takeover();
    this.visible = visible; this.layout();
  }
  private layout() {
    for (const [id, tab] of this.tabs) {
      tab.view.setBounds(this.bounds);
      tab.view.setVisible(this.visible && id === this.activeId && this.bounds.width >= 200 && this.bounds.height >= 160);
    }
  }
  async open(raw: string, accountId: string | null) {
    const url = browserWorkspaceUrl(raw);
    if (this.tabs.size >= 6) throw Error('最多打开 6 个网页，请先关闭一个');
    if (accountId && !(await listMediaAccounts()).some(a => a.id === accountId && a.profileId === this.profileId && !a.autoDisabled)) throw Error('该账号不属于当前工作空间或已停用');
    if (this.isDisposed || (await getActiveProfile())?.id !== this.profileId) throw Error('工作空间已变化，请重新打开浏览器');
    if (this.tabs.size >= 6) throw Error('最多打开 6 个网页');
    this.takeover();
    const partition = browserWorkspacePartition(this.profileId, accountId);
    configureWorkspaceSession(partition);
    const view = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false } });
    const id = randomUUID(), wc = view.webContents;
    const tab: Tab = { view, revision: 0, state: { id, url, title: '新网页', loading: true, error: '', accountId, canGoBack: false, canGoForward: false, zoom: .8 } };
    wc.setZoomFactor(.8);
    this.tabs.set(id, tab); this.activeId = id;
    this.win.contentView.addChildView(view); this.layout();
    const sync = () => {
      if (wc.isDestroyed()) return;
      tab.state.url = wc.getURL() || url; tab.state.title = wc.getTitle() || '新网页';
      tab.state.loading = wc.isLoading();
      tab.state.canGoBack = wc.navigationHistory.canGoBack(); tab.state.canGoForward = wc.navigationHistory.canGoForward();
      this.emit();
    };
    wc.on('did-start-loading', () => { tab.state.error = ''; sync(); });
    wc.on('did-stop-loading', () => { wc.setZoomFactor(tab.state.zoom ?? .8); sync(); }); wc.on('page-title-updated', sync);
    wc.on('did-navigate', () => { tab.revision++; sync(); });
    wc.on('did-navigate-in-page', () => { tab.revision++; sync(); });
    wc.on('did-fail-load', (_e, code, _description, _url, main) => { if (main && code !== -3) { tab.state.error = `网页加载失败（${code}），可刷新重试`; sync(); } });
    wc.on('render-process-gone', () => { this.takeover('网页暂时打不开，请刷新重试'); tab.state.error = this.message; this.emit(); });
    const navigation = (event: Electron.Event, target: string) => {
      try { browserWorkspaceUrl(target); } catch { event.preventDefault(); this.takeover('此链接不能在工作区中打开'); }
    };
    wc.on('will-navigate', navigation); wc.on('will-redirect', navigation);
    wc.on('will-attach-webview', event => event.preventDefault());
    wc.setWindowOpenHandler(({ url: target }) => {
      try { browserWorkspaceUrl(target); this.takeover('已打开新网页'); void this.open(target, accountId).catch(error => { this.message = String(error.message); this.emit(); }); } catch { /* deny non-web protocols */ }
      return { action: 'deny' };
    });
    wc.on('before-input-event', () => { if (!this.injecting) { tab.readTaskUrl = undefined; if (this.productTabId === tab.state.id) this.productTabId = null; if (this.controller) this.takeover(); } });
    wc.on('before-mouse-event', (_e, mouse) => {
      if (!this.injecting && ['mouseDown', 'mouseWheel'].includes(mouse.type)) { tab.readTaskUrl = undefined; if (this.productTabId === tab.state.id) this.productTabId = null; if (this.controller) this.takeover(); }
    });
    this.emit();
    void wc.loadURL(url).catch(() => { tab.state.loading = false; tab.state.error = '网页未能打开，请检查地址后重试'; this.emit(); });
    return id;
  }
  /** Read public product pages in the built-in browser; keep the originating editor mounted.
   * No account cookies, page actions, downloads, or app preload are exposed to the site. */
  async readProduct(url: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (isDownloadUrl(url)) throw Error('请提供产品介绍页，安装包链接不能读取为产品资料');
    const target = browserWorkspaceUrl(url);
    if (this.busy()) throw Error('浏览器正在处理其他任务，请稍后再读取产品网址');
    // Finish an automatic home open before acquiring this operation's tab.
    if (this.homePromise) await this.homePromise;
    signal.throwIfAborted();
    const owned = this.tabs.get(this.productTabId ?? '');
    const id = owned && !owned.view.webContents.isDestroyed() ? this.productTabId! : await this.open(target, null);
    this.productTabId = id;
    this.activeId = id; this.layout();
    const tab = this.tabs.get(id)!;
    const wc = tab.view.webContents;
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(90_000)]);
    this.controller = controller;
    const stopLoading = () => { if (!wc.isDestroyed() && this.controller === controller) wc.stop(); };
    combined.addEventListener('abort', stopLoading, { once: true });
    if (!this.visible && (this.bounds.width < 200 || this.bounds.height < 160)) {
      tab.view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    }
    let firstPage = !owned;
    const check = async () => {
      combined.throwIfAborted();
      if (this.isDisposed || wc.isDestroyed() || this.activeId !== id || this.controller !== controller ||
          (await getActiveProfile())?.id !== this.profileId) throw Error('读取已暂停，请回到产品资料重新读取');
      combined.throwIfAborted();
    };
    const bounded = async <T>(work: Promise<T>, pageSignal: AbortSignal): Promise<T> => {
      pageSignal.throwIfAborted();
      let abort!: () => void;
      try {
        return await Promise.race([work, new Promise<never>((_, reject) => {
          abort = () => reject(Error('网页读取已暂停或等待过久，请重试'));
          pageSignal.addEventListener('abort', abort, { once: true });
          if (pageSignal.aborted) abort();
        })]);
      } finally { pageSignal.removeEventListener('abort', abort); }
    };
    const read = async (address: string, childSignal?: AbortSignal): Promise<FetchPageResult> => {
      const pageSignal = AbortSignal.any([combined, ...(childSignal ? [childSignal] : []), AbortSignal.timeout(address === target ? 45_000 : 15_000)]);
      await check();
      if (isDownloadUrl(address)) return { ok: false, unsupported: true, error: '这是文件下载链接，请使用产品介绍页' };
      const next = browserWorkspaceUrl(address);
      this.message = '正在读取产品官网'; this.emit();
      if (!firstPage) await bounded(wc.loadURL(next), pageSignal);
      firstPage = false;
      while (wc.isLoading()) { await bounded(new Promise(resolve => setTimeout(resolve, 100)), pageSignal); await check(); }
      const revision = tab.revision;
      const sample = async (step: 'scan' | 'observe' | 'restore') => {
        await check();
        const snapshot: ReturnType<typeof productPageSnapshot> = await bounded(
          wc.executeJavaScript(`(${productPageSnapshot.toString()})(${JSON.stringify(step)})`, false), pageSignal);
        await check();
        if (revision !== tab.revision) throw Error('网页已变化，请重新读取');
        return snapshot;
      };
      const delay = (ms: number) => bounded(new Promise(resolve => setTimeout(resolve, ms)), pageSignal);
      const raw = await collectProductPage(sample, delay, address === target, async(label,url)=>{
        // Capture only the submitted public entry page, before navigation to another scene.
        if(new URL(url).origin!==new URL(target).origin || wc.getURL()!==url || /\/(?:login|signin|oauth|captcha)(?:[/?#]|$)/i.test(url))return;
        await check();
        const image=await wc.capturePage().catch(()=>null);
        await check();
        if(!image || image.isEmpty() || wc.getURL()!==url || tab.revision!==revision)return;
        const assetId=randomUUID(), dir=join(app.getPath('userData'),'assets',this.profileId);
        await mkdir(dir,{recursive:true});
        const filePath=join(dir,assetId+'.jpg');
        await writeFile(filePath,image.toJPEG(82),{mode:0o600});await check();
        await addAsset({id:assetId,profileId:this.profileId,kind:'real',type:'screenshot',title:'官网场景 · '+label,filePath,body:url,tags:['官网示例'],createdAt:Date.now()});
      });
      if (!raw || typeof raw.text !== 'string' || raw.text.trim().length < 30) return { ok: false, error: '这个页面暂时没有读到产品介绍；你可以在浏览器查看后重试' };
      if (typeof raw.url !== 'string' || !Array.isArray(raw.links)) throw Error('暂时没有读到完整页面，请重试');
      const finalHost = new URL(raw.url).hostname.replace(/^www\./, '');
      const siteHost = new URL(target).hostname.replace(/^www\./, '');
      if (![siteHost, `docs.${siteHost}`, `help.${siteHost}`].includes(finalHost)) return { ok: false, error: '网站跳转到了其他地址，请提供最终的产品官网后重试' };
      // A login/challenge screen is not a product description.
      if (/\/(?:login|signin|oauth|captcha)(?:[/?#]|$)/i.test(raw.url) || /验证您是真人|完成安全验证|verify you are human|checking your browser/i.test(raw.text)) {
        return { ok: false, error: '网站需要你先完成登录或验证，请打开内置浏览器处理后重新读取' };
      }
      return { ok: true, text: raw.text, url: raw.url, links: raw.links, incomplete: raw.incomplete };
    };
    try {
      const result = await researchProduct(target, combined, read);
      await check();
      this.message = result.ok ? '产品资料已读取' : '暂时没有读到产品资料';
      return result;
    } finally {
      combined.removeEventListener('abort', stopLoading);
      if (this.controller === controller) { if (!wc.isDestroyed()) wc.stop(); this.controller = null; this.layout(); this.emit(); }
    }
  }

  /** Formal jobs use the same visible surface and human-takeover boundary as chat. */
  /** Read a submitted job's receipt without focusing a tab or replacing its editor. */
  async receipt<T>(url: string, accountId: string, taskSignal: AbortSignal, work: (page: Pick<EmbeddedPage, 'contents' | 'signal' | 'check'>) => Promise<T>) {
    const token = getApiToken();
    const signal = AbortSignal.any([taskSignal, AbortSignal.timeout(90_000)]);
    const check = async () => {
      signal.throwIfAborted();
      if (this.isDisposed || getApiToken() !== token || (await getActiveProfile())?.id !== this.profileId) throw Error('工作空间已变化');
    };
    await check();
    if (!(await listMediaAccounts()).some(a => a.id === accountId && a.profileId === this.profileId)) throw Error('账号不属于当前档案');
    const partition = browserWorkspacePartition(this.profileId, accountId);
    configureWorkspaceSession(partition);
    const view = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.setBounds({ x: 0, y: 0, width: 1280, height: 900 });
    const abort = () => { if (!contents.isDestroyed()) contents.close(); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      await check();
      await contents.loadURL(browserWorkspaceUrl(url));
      await check();
      return await work({ contents, signal, check });
    } finally {
      signal.removeEventListener('abort', abort);
      abort();
    }
  }
  async task<T>(url: string, accountId: string, signal: AbortSignal, work: (page: EmbeddedPage) => Promise<T>, options: { reuse?: boolean | "exact"; refresh?: boolean } = {}): Promise<T> {
    if (this.controller || this.pendingTask) throw Error('内置浏览器正在执行任务，请先等待完成或接管');
    const target = browserWorkspaceUrl(url);
    if (signal.aborted) throw Error('内置浏览器任务已暂停');
    if (this.isDisposed || (await getActiveProfile())?.id !== this.profileId) throw Error('工作空间已变化');
    if (!(await listMediaAccounts()).some(a => a.id === accountId && a.profileId === this.profileId && !a.autoDisabled)) throw Error('该账号不属于当前工作空间或已停用');
    const reusable = [...this.tabs.entries()].filter(([, t]) => t.state.accountId === accountId && !t.view.webContents.isDestroyed());
    const existing = options.reuse === "exact" ? reusable.find(([, t]) => t.view.webContents.getURL() === target) : options.reuse ? reusable.find(([, t]) =>
      t.state.accountId === accountId && !t.view.webContents.isDestroyed() &&
      (t.readTaskUrl === target || t.state.url === target)) ?? reusable.find(([, t]) => !!t.readTaskUrl) : undefined;
    const id = existing?.[0] ?? await this.open(target, accountId);
    if (existing && (options.refresh || existing[1].readTaskUrl !== target && existing[1].state.url !== target)) {
      await existing[1].view.webContents.loadURL(target);
    }
    if (options.reuse) this.tabs.get(id)!.readTaskUrl = target;
    this.activeId = id; this.layout(); this.emit();
    this.win.webContents.send('browser-workspace:reveal', { profileId: this.profileId });
    const tab = this.tabs.get(id)!;
    const controller = new AbortController();
    this.pendingTask = controller;
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) controller.abort();
    const token = getApiToken();
    const check = async () => {
      if (controller.signal.aborted || this.isDisposed || tab.view.webContents.isDestroyed() || this.activeId !== id) throw Error('内置浏览器任务已暂停，请核对页面后继续');
      if ((await getActiveProfile())?.id !== this.profileId || token !== getApiToken()) throw Error('档案或登录已变化，已停止浏览器任务');
      if (controller.signal.aborted) throw Error('内置浏览器任务已暂停');
    };
    try {
      // Let React mount and measure the native viewport before acquiring AI control.
      const deadline = Date.now() + 30_000;
      while (!this.visible || this.bounds.width < 200 || this.bounds.height < 160 || tab.view.webContents.isLoading()) {
        await check();
        if (Date.now() > deadline) throw Error('请展开内置浏览器并等待网页加载后重试');
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      await check(); this.pendingTask = null; this.controller = controller;
      const page: EmbeddedPage = {
        contents: tab.view.webContents, signal: controller.signal,
        check: async () => { await check(); if (!this.visible || this.controller !== controller) throw Error('浏览器已隐藏或被接管'); },
        bounds: () => tab.view.getBounds(), revision: () => tab.revision,
        progress: message => { this.message = message; this.emit(); },
        input: async action => { await page.check(); this.injecting = true; try { await action(); } finally { this.injecting = false; } },
      };
      this.message = '正在内置浏览器核对账号'; this.emit();
      const result = await work(page);
      this.add('assistant', '本次任务已完成，结果已回传 Gravity。');
      return result;
    } catch (error) {
      this.add('assistant', error instanceof Error ? error.message : '内置浏览器任务中断'); throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.pendingTask === controller) this.pendingTask = null;
      if (this.controller === controller) this.takeover('网页已交还给你');
    }
  }
  private preparingDraft = false;
  async xhsDraft(taskId: string, variantId: string, expectedId?: string) {
    if (apiMode() || this.busy() || this.preparingDraft) throw Error('请先确认本地模式且浏览器空闲');
    this.preparingDraft = true;
    try {
      const editor = 'https://creator.xiaohongshu.com/publish/publish';
      const ses = session.fromPartition(browserWorkspacePartition(this.profileId, null));
      const account = await creatorSession(ses);
      if (expectedId === undefined) return { ...account, count: 0 };
      if (account.id !== expectedId) throw Error('登录账号已变化，请重新核对');
      const note = await loadLocalNote(this.profileId, taskId, variantId);
      const existing = [...this.tabs.values()].find(t => !t.state.accountId && !t.view.webContents.isDestroyed()
        && t.view.webContents.getURL().split(/[?#]/)[0] === editor);
      const id = existing?.state.id ?? await this.open(editor, null);
      const tab = this.tabs.get(id);
      if (!tab) throw Error('未找到小红书编辑页');
      this.activeId = id;
      this.layout();
      this.emit();
      this.win.webContents.send('browser-workspace:reveal', { profileId: this.profileId });
      const wc = tab.view.webContents;
      for (let i = 0; i < 100 && (!wc.getURL() || wc.isLoadingMainFrame()); i++)
        await new Promise(resolve => setTimeout(resolve, 150));
      const current = await creatorSession(ses);
      if (current.id !== account.id || wc.session !== ses || this.activeId !== id || this.busy() ||
        (await getActiveProfile())?.id !== this.profileId || wc.getURL().split(/[?#]/)[0] !== editor)
        throw Error('当前账号、档案或编辑页面已变化，请重新核对');
      this.message = '正在上传配图和填写文案，不会点击发布';
      this.emit();
      const count = await fillLocalNote(wc, current, note);
      this.message = '已填写 ' + count + ' 张配图、标题和正文，尚未发布';
      this.emit();
      return { ...current, count };
    } catch (error) {
      this.message = error instanceof Error ? error.message : '填写未完成，请检查小红书页面';
      this.emit();
      throw error;
    } finally {
      this.preparingDraft = false;
    }
  }
  async command(command: WorkspaceCommand) {
    if (!command || typeof command.kind !== 'string') throw Error('浏览器操作无效');
    if (command.kind === 'open') { await this.open(browserWorkspaceAddress(command.url), command.accountId || null);
      this.win.webContents.send('browser-workspace:reveal', { profileId: this.profileId }); return this.state(); }
    if (command.kind === 'takeover') { this.takeover(); return this.state(); }
    if (command.kind === 'run') { this.run(command); return this.state(); }
    if (this.busy()) this.takeover();
    if (command.kind === 'select') {
      if (!this.tabs.has(command.id)) throw Error('网页已关闭');
      this.activeId = command.id; this.layout(); this.emit(); return this.state();
    }
    if (command.kind === 'close') {
      const tab = this.tabs.get(command.id);
      if (tab) { this.tabs.delete(command.id); this.win.contentView.removeChildView(tab.view); tab.view.webContents.close(); }
      if (command.id === this.activeId) this.activeId = [...this.tabs.keys()].at(-1) ?? null;
      this.layout(); this.emit(); return this.state();
    }
    const tab = this.tabs.get(this.activeId ?? '');
    if (!tab) throw Error('请先打开网站');
    const wc = tab.view.webContents;
    if (command.kind === 'zoom') {
      if (command.factor !== 'fit' && (!Number.isFinite(command.factor) || command.factor < .5 || command.factor > 1.5)) throw Error('页面缩放范围为 50%–150%');
      let factor = command.factor;
      if (factor === 'fit') {
        const revision = ++tab.revision;
        wc.setZoomFactor(1);
        try {
          // Layout dimensions only: no page content, controls or platform statistics.
          const width = await wc.executeJavaScript('Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0, window.innerWidth)', false);
          if (tab.revision !== revision || this.tabs.get(this.activeId ?? '') !== tab) return this.state();
          if (!Number.isFinite(width) || width <= 0) throw Error('页面尚未加载，请稍后重试');
          factor = Math.min(1, Math.max(.5, Math.floor(this.bounds.width / width * 100) / 100));
        } catch (error) { if (!wc.isDestroyed()) wc.setZoomFactor(tab.state.zoom ?? .8); throw error; }
      }
      tab.state.zoom = factor; tab.revision++; wc.setZoomFactor(factor); this.emit(); return this.state();
    }
    if (command.kind === 'navigate') { tab.readTaskUrl = undefined; if (this.productTabId === tab.state.id) this.productTabId = null; void wc.loadURL(browserWorkspaceAddress(command.url)).catch(() => {}); }
    else if (command.kind === 'reload') wc.reload();
    else if (command.kind === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (command.kind === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    this.emit(); return this.state();
  }
  private run(input: Extract<WorkspaceCommand, { kind: 'run' }>) {
    if (this.controller || this.pendingTask) throw Error('正在执行，请先接管或等待完成');
    if (typeof input.goal !== 'string' || !input.goal.trim() || input.goal.length > 4000 || typeof input.readOnly !== 'boolean' || (input.text !== undefined && (typeof input.text !== 'string' || input.text.length > 20000))) throw Error('请简短说明本次任务');
    const tab = this.tabs.get(this.activeId ?? '');
    if (!tab || !this.visible || this.bounds.width < 200 || this.bounds.height < 160) throw Error('请先打开并显示一个网站');
    if (tab.state.loading) throw Error('网页正在加载，请稍后再交给 AI');
    browserWorkspaceUrl(tab.view.webContents.getURL());
    const base = validateApiBaseUrl(apiBaseUrl() ?? ''), token = getApiToken();
    if (!base || !token) throw Error('请先登录 Gravity 服务，再使用 AI 操作');
    const controller = new AbortController(); this.controller = controller;
    this.add('user', input.goal); this.message = '正在查看网页'; this.emit();
    const current = () => this.controller === controller && !controller.signal.aborted && this.visible && !tab.view.webContents.isDestroyed() && this.tabs.get(this.activeId ?? '') === tab;
    void (async () => {
      const wc = tab.view.webContents, history: string[] = [];
      try {
        const origin = new URL(wc.getURL()).origin, started = Date.now();
        let previous = '', repeats = 0;
        for (let step = 0; step < 20; step++) {
          if (!current()) return;
          if (Date.now() - started > 8 * 60_000) throw Error('本次操作时间较长，已暂停，可从当前网页继续');
          if ((await getActiveProfile())?.id !== this.profileId || token !== getApiToken()) throw Error('工作空间或登录已变化，已停止');
          if (!current()) return;
          if (new URL(wc.getURL()).origin !== origin) throw Error('页面已转到其他网站，请核对后重新交给 AI');
          const revision = tab.revision, bounds = tab.view.getBounds();
          const screenshot = await wc.capturePage();
          if (screenshot.isEmpty()) throw Error('当前网页暂时无法截图，请展开窗口后重试');
          const image = screenshot.resize({ width: Math.min(1400, screenshot.getSize().width) });
          const request: BrowserVisionRequest = { goal: `${input.goal}\n完成时在 done.data.summary 中用中文说明看到的结果。不要操作评论、收藏、热点采集；这些功能尚未开放。不得发布、购买、删除或修改账号权限。`, mode: input.readOnly ? 'read' : 'edit', frame: randomUUID(), history, fields: input.text ? { text: input.text } : {}, image: { dataUrl: `data:image/jpeg;base64,${image.toJPEG(75).toString('base64')}`, ...image.getSize() } };
          this.message = `正在查看网页`; this.emit();
          const response = await fetch(`${base}/api/v1/proxy/browser-vision`, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(request), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]) });
          if (!response.ok) throw Error(response.status === 404 ? '网页助手暂时不可用，你可以直接操作网页' : `网页助手暂时不可用，你可以直接操作网页`);
          const result = await response.json();
          const { action } = parseBrowserVisionDecision(result.result, request);
          if (!current()) return;
          if ((await getActiveProfile())?.id !== this.profileId || token !== getApiToken()) throw Error('工作空间或登录已变化，已停止');
          if (!current()) return;
          if (revision !== tab.revision || JSON.stringify(bounds) !== JSON.stringify(tab.view.getBounds())) { history.push('页面发生变化，重新观察'); continue; }
          if (action.kind === 'blocked') throw Error(action.reason);
          if (action.kind === 'done') { this.add('assistant', typeof action.data.summary === 'string' ? action.data.summary.slice(0, 3000) : '本次页面核对已完成，你可以继续操作。'); this.takeover('已完成，网页由你继续操作'); return; }
          if (action.kind === 'upload') throw Error('本工作区尚未授权素材上传，请手动选择文件');
          const signature = JSON.stringify(action);
          repeats = signature === previous ? repeats + 1 : 0; previous = signature;
          if (repeats >= 3) throw Error('页面连续没有进展，已暂停，请核对页面');
          if (action.kind === 'click' || action.kind === 'type') {
            const fresh = await wc.capturePage();
            if (!current()) return;
            // Compare the intended target in screenshot pixels before trusting old coordinates.
            const size = screenshot.getSize();
            if (JSON.stringify(size) !== JSON.stringify(fresh.getSize())) { history.push('画面尺寸变化，重新观察'); continue; }
            const crop = { x: Math.max(0, Math.min(size.width - 1, Math.round(action.x * size.width) - 40)), y: Math.max(0, Math.min(size.height - 1, Math.round(action.y * size.height) - 24)), width: 1, height: 1 };
            crop.width = Math.min(80, size.width - crop.x); crop.height = Math.min(48, size.height - crop.y);
            if (!screenshot.crop(crop).toBitmap().equals(fresh.crop(crop).toBitmap())) { history.push('目标区域变化，重新观察'); continue; }
          }
          if (!current()) return;
          this.injecting = true;
          try {
            if (action.kind === 'click' || action.kind === 'type') {
              const x = Math.round(action.x * bounds.width), y = Math.round(action.y * bounds.height);
              wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
              wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
              if (action.kind === 'type') { wc.selectAll(); await wc.insertText(request.fields[action.field]); }
            } else if (action.kind === 'scroll') wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(bounds.width / 2), y: Math.round(bounds.height / 2), deltaY: action.direction === 'down' ? -Math.round(bounds.height * .6) : Math.round(bounds.height * .6), deltaX: 0 });
          } finally { this.injecting = false; }
          history.push(signature.slice(0, 250));
          this.message = action.kind === 'wait' ? '等待网页加载' : action.kind === 'scroll' ? '正在继续查看网页' : `已操作「${action.label}」，正在核对`; this.emit();
          await new Promise(resolve => setTimeout(resolve, action.kind === 'wait' ? 1200 : 500));
        }
        if (current()) throw Error('还没完成，你可以重新开始任务或直接操作网页');
      } catch (error) {
        if (current()) { const message = error instanceof Error ? error.message : '本次操作中断'; this.add('assistant', message); this.takeover(message); }
      } finally { if (this.controller === controller) this.takeover(); }
    })();
  }
  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.takeover();
    if (!this.win.isDestroyed()) this.win.webContents.off('did-start-loading', this.rendererReload);
    this.win.off('hide', this.hide); this.win.off('minimize', this.hide); this.win.off('resize', this.resizing);
    for (const tab of this.tabs.values()) { if (!this.win.isDestroyed()) this.win.contentView.removeChildView(tab.view); if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close(); }
    this.tabs.clear(); this.activeId = null;
  }
}

const workspaces = new Map<number, BrowserWorkspace>();
export function browserWorkspaceBusy() { return [...workspaces.values()].some(workspace => workspace.busy()); }
export async function activeBrowserWorkspace() {
  const profile = await getActiveProfile();
  if (!profile) throw Error('请先选择档案');
  const win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && !w.getParentWindow());
  if (!win) throw Error('请先打开 Gravity 工作窗口');
  return workspaceFor(win, profile.id);
}
function workspaceFor(win: BrowserWindow, profileId: string) {
  let workspace = workspaces.get(win.id);
  if (!workspace || workspace.isDisposed || workspace.profileId !== profileId) {
    workspace?.dispose(); workspace = new BrowserWorkspace(win, profileId); workspaces.set(win.id, workspace);
    win.once('closed', () => workspaces.delete(win.id));
  }
  return workspace;
}
export function registerBrowserWorkspaceIpc() {
  async function get(event: Electron.IpcMainInvokeEvent, profileId: string) {
    const profile = await getActiveProfile();
    if (!profile || profile.id !== profileId) throw Error('工作空间已变化，请重新打开浏览器');
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw Error('工作窗口不可用');
    return workspaceFor(win, profileId);
  }
  secureHandle('browser-workspace:xhs-draft', async (e, profileId: string, taskId: string, variantId: string, expectedId?: string) =>
    (await get(e, profileId)).xhsDraft(taskId, variantId, expectedId));
  secureHandle('browser-workspace:state', async (e, profileId: string) => (await get(e, profileId)).state());
  secureHandle('browser-workspace:command', async (e, profileId: string, command: WorkspaceCommand) => (await get(e, profileId)).command(command));
  secureHandle('browser-workspace:bounds', async (e, profileId: string, bounds: WorkspaceBounds, visible: boolean) => {
    const workspace = await get(e, profileId);
    workspace.setBounds(nativeViewBounds(bounds, e.sender.getZoomFactor()), visible === true);
    if (visible === true) await workspace.ensureHome();
  });
  secureHandle('browser-workspace:hide', e => { const win = BrowserWindow.fromWebContents(e.sender); if (win) workspaces.get(win.id)?.setBounds({ x: 0, y: 0, width: 0, height: 0 }, false); });
}
