import { parseBrowserVisionDecision, type BrowserVisionRequest, type BrowserVisionDecision } from '../../../../packages/core/src/platforms/browser/browser-vision';
import { visualTargetUnchanged } from './visualFrame';

export interface VisualTask {
  goal: string;
  mode: 'read' | 'edit';
  fields?: Record<string, string>;
  files?: Record<string, string>;
  origins: string[];
  signal?: AbortSignal;
  progress?(message: string): void | Promise<void>;
  /** Re-check account identity before input and before accepting output. */
  verify?(): Promise<void>;
  /** Only the publish coordinator may supply this, after durable server submission permission. */
  commitPoint?(data: Record<string, unknown>): { x: number; y: number };
}
export type VisualPlanner = (r: BrowserVisionRequest, signal?: AbortSignal) => Promise<BrowserVisionDecision>;
let running = false;

/** Generic CDP transport only: all semantic decisions use screenshots, never DOM selectors. */
export async function runVisualBrowser(tabId: number, task: VisualTask, decide: VisualPlanner): Promise<Record<string, unknown>> {
  if (running) throw Error('另一项视觉任务正在执行，请稍后再试');
  running = true;
  let attached = false;
  const target = { tabId };
  const command = (method: string, params?: Record<string, unknown>) => chrome.debugger.sendCommand(target, method, params);
  const check = async () => {
    if (task.signal?.aborted) throw Error('视觉任务已取消');
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url || !task.origins.includes(new URL(tab.url).origin)) throw Error('页面已离开本次任务允许的网站');
    return tab.url;
  };
  const pause = (ms: number) => new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); task.signal?.removeEventListener('abort', abort); reject(Error('视觉任务已取消')); };
    const timer = setTimeout(() => { task.signal?.removeEventListener('abort', abort); resolve(); }, ms);
    task.signal?.addEventListener('abort', abort, { once: true });
    if (task.signal?.aborted) abort();
  });
  try {
    await check();
    await chrome.debugger.attach(target, '1.3'); attached = true;
    const history: string[] = [];
    const uploaded = new Set<string>();
    let lastClick: { x: number; y: number } | undefined, repeatedClicks = 0;
    const typed = new Map<string, number>();
    let repeats = 0, previous = '', previousImage = '';
    const deadline = Date.now() + 8 * 60_000;
    for (let step = 0; step < 24 && Date.now() < deadline; step++) {
      const url = await check();
      await task.verify?.();
      await task.progress?.(`正在观察页面（第 ${step + 1} 步）${history.length ? '；上一步：' + history[history.length - 1] : ''}`);
      const metrics = await command('Page.getLayoutMetrics');
      const viewport = metrics.cssVisualViewport;
      if (!viewport || viewport.scale !== 1 || viewport.offsetX || viewport.offsetY) throw Error('请恢复浏览器默认缩放后再试');
      const width = Math.round(viewport.clientWidth), height = Math.round(viewport.clientHeight);
      if (width < 100 || height < 100) throw Error('浏览器窗口过小，请展开后重试');
      const capture = () => command('Page.captureScreenshot', { format: 'jpeg', quality: 75, captureBeyondViewport: false,
        clip: { x: viewport.pageX, y: viewport.pageY, width, height, scale: 1 } });
      const shot = await capture();
      const request: BrowserVisionRequest = { goal: task.goal, mode: task.mode, fields: task.fields ?? {}, files: Object.keys(task.files ?? {}), history,
        frame: crypto.randomUUID(), image: { dataUrl: `data:image/jpeg;base64,${shot.data}`, width, height } };
      const decision = parseBrowserVisionDecision(await decide(request, task.signal), request);
      if (await check() !== url) { history.push('识别期间页面跳转，重新观察'); continue; }
      const now = (await command('Page.getLayoutMetrics')).cssVisualViewport;
      if (['clientWidth', 'clientHeight', 'pageX', 'pageY', 'scale'].some(k => now[k] !== viewport[k])) { history.push('视口发生变化，重新观察'); continue; }
      const action = decision.action;
      if (action.kind === 'blocked') throw Error(action.reason);
      if (action.kind === 'done') {
        await task.verify?.();
        if (task.commitPoint) {
          const point = task.commitPoint(action.data);
          if (![point.x, point.y].every(n => Number.isFinite(n) && n > 0 && n < 1)) throw Error('提交坐标无效');
          if (!await visualTargetUnchanged(shot.data, (await capture()).data, point.x, point.y)) throw Error('提交按钮画面已变化，已停止点击，请核对结果');
          await check();
          // No retry after mouse-down: a lost response may mean the platform already received it.
          await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(point.x * width), y: Math.round(point.y * height), button: 'left', clickCount: 1 });
          await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(point.x * width), y: Math.round(point.y * height), button: 'left', clickCount: 1 });
        }
        return action.data;
      }
      const signature = JSON.stringify(action);
      // A blinking caret changes JPEG bytes. Bound repeated input independently
      // of full-frame equality; tiny coordinate/label changes are not progress.
      if (action.kind === 'click') {
        repeatedClicks = lastClick && Math.abs(action.x - lastClick.x) < .025 && Math.abs(action.y - lastClick.y) < .025 ? repeatedClicks + 1 : 0;
        lastClick = action;
        if (repeatedClicks >= 2) throw Error('同一控件连续点击未推进，已停止并保留现场');
      } else { lastClick = undefined; repeatedClicks = 0; }
      if (action.kind === 'type' && (typed.get(action.field) ?? 0) >= 2) throw Error(`字段 ${action.field} 两次输入后仍未确认，已停止并保留现场`);
      repeats = signature === previous && shot.data === previousImage ? repeats + 1 : 0; previous = signature; previousImage = shot.data;
      if (repeats >= 3) throw Error('页面连续没有进展，已停止并保留现场');
      if (action.kind === 'click' || action.kind === 'type' || action.kind === 'upload') {
        await task.verify?.();
        if (!await visualTargetUnchanged(shot.data, (await capture()).data, action.x, action.y)) { history.push('目标控件画面发生变化，未点击，重新观察'); continue; }
        await check();
        const x = Math.round(action.x * width), y = Math.round(action.y * height);
        const click = async () => {
          await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
          await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        };
        if (action.kind === 'upload') {
          if (action.files.some(f => uploaded.has(f))) throw Error('素材已上传过，停止重复上传，请核对页面');
          let chooser: { backendNodeId?: number } | undefined;
          const listener = (source: { tabId?: number }, method: string, params?: { backendNodeId?: number }) => {
            if (source.tabId === tabId && method === 'Page.fileChooserOpened') chooser = params;
          };
          chrome.debugger.onEvent.addListener(listener);
          try {
            await command('Page.enable');
            await command('Page.setInterceptFileChooserDialog', { enabled: true });
            await click();
            for (let i = 0; i < 20 && !chooser; i++) { await check(); await pause(100); }
            if (!chooser?.backendNodeId) throw Error('未打开文件选择入口，请在页面核对');
            await command('DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files: action.files.map(f => task.files![f]) });
            action.files.forEach(f => uploaded.add(f));
          } finally {
            chrome.debugger.onEvent.removeListener(listener);
            await command('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
          }
        } else await click();
        if (action.kind === 'type') {
          // Browser-level editing command works across contenteditable/input and OS platforms.
          await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', commands: ['selectAll'] });
          await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA' });
          await command('Input.insertText', { text: request.fields[action.field] });
          typed.set(action.field, (typed.get(action.field) ?? 0) + 1);
        }
      } else if (action.kind === 'scroll') {
        await command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: width / 2, y: height / 2, deltaX: 0, deltaY: (action.direction === 'down' ? 1 : -1) * height * 0.65 });
      }
      history.push(signature.slice(0, 250));
      await pause(action.kind === 'wait' ? 1200 : 450);
    }
    throw Error('本次观察已达到等待上限，页面已保留，可稍后继续');
  } finally {
    if (attached) await chrome.debugger.detach(target).catch(() => {});
    running = false;
  }
}
