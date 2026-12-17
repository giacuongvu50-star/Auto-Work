import type { WebContents, Rectangle } from 'electron';
import { randomUUID } from 'node:crypto';
import { parseBrowserVisionDecision, type BrowserVisionRequest } from '@gravity/core';
import { apiBaseUrl, getApiToken } from './apiClient';
import { validateApiBaseUrl } from './apiTransport';

export interface EmbeddedPage {
  contents: WebContents;
  signal: AbortSignal;
  check(): Promise<void>;
  bounds(): Rectangle;
  revision(): number;
  progress(message: string): void;
  input(action: () => Promise<void> | void): Promise<void>;
}
export interface EmbeddedVisualTask {
  goal: string; mode: 'read' | 'edit'; fields: Record<string, string>;
  verify(): Promise<void>;
  files?: Record<string, string>;
  allowedOrigins?: readonly string[];
  /** Restricted observation workflows may open comment panels, never type or upload. */
  observation?: { accept(data: Record<string, unknown>): boolean; scrollPoint?: { x: number; y: number } };
  /** Only a formal job with a durable server receipt can supply this callback. */
  commit?: (data: Record<string, unknown>) => Promise<{ x: number; y: number }>;
}
const origins = new Set(['https://www.zhihu.com', 'https://zhuanlan.zhihu.com']);
export function publishPoint(data: Record<string, unknown>) {
  if (data.ready !== true || typeof data.label !== 'string' || !/^(发布|发布文章|发布笔记|发布视频|投稿|投递|立即发布|提交|publish|submit)$/i.test(data.label.trim())
    || ![data.x, data.y].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1)) throw Error('未确认可用的最终发布按钮');
  return { x: data.x as number, y: data.y as number };
}

/** The chooser supplies the input node. Only task-owned files can be selected. */
async function upload(page: EmbeddedPage, click: () => void, files: string[], verify: () => Promise<void>) {
  const debuggerApi = page.contents.debugger;
  if (debuggerApi.isAttached()) throw Error('浏览器正在调试，请结束调试后重试');
  debuggerApi.attach('1.3');
  let node: number | undefined;
  const listener = (_event: Electron.Event, method: string, params: { backendNodeId?: number }) => {
    if (method === 'Page.fileChooserOpened') node = params.backendNodeId;
  };
  debuggerApi.on('message', listener);
  try {
    await debuggerApi.sendCommand('Page.enable');
    await debuggerApi.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true });
    click();
    for (let i = 0; !node && i < 30; i++) {
      await page.check();
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!node) throw Error('页面没有打开素材选择框，请核对上传入口');
    await verify();
    await debuggerApi.sendCommand('DOM.setFileInputFiles', { backendNodeId: node, files });
  } finally {
    debuggerApi.removeListener('message', listener);
    if (debuggerApi.isAttached()) debuggerApi.detach();
  }
}

/** Native capture/input only. The model cannot supply code, selectors or arbitrary text. */
export async function runEmbeddedVision(page: EmbeddedPage, task: EmbeddedVisualTask) {
  const base = validateApiBaseUrl(apiBaseUrl() ?? ''), token = getApiToken();
  if (!base || !token) throw Error('请先登录 Gravity');
  const wc = page.contents, history: string[] = [], typed = new Map<string, number>();
  const uploaded = new Set<string>();
  let previous = '', repeats = 0, rejectedCommentClicks = 0;
  const check = async () => {
    await page.check();
    if (token !== getApiToken() || !(task.allowedOrigins ? task.allowedOrigins.includes(new URL(wc.getURL()).origin) : origins.has(new URL(wc.getURL()).origin))) throw Error('登录或网站已变化，已停止');
    await task.verify(); await page.check();
  };
  const started = Date.now();
  for (let step = 0; step < 24; step++) {
    await check();
    if (Date.now() - started > 8 * 60_000) throw Error('视觉操作超时，请核对现场后继续');
    const revision = page.revision(), bounds = page.bounds();
    const screenshot = await wc.capturePage();
    if (screenshot.isEmpty()) throw Error('页面暂时无法截图');
    const image = screenshot.resize({ width: Math.min(1400, screenshot.getSize().width) });
    const request: BrowserVisionRequest = { goal: task.goal, mode: task.mode, fields: task.fields, files: Object.keys(task.files ?? {}), frame: randomUUID(), history: history.slice(-40),
      image: { dataUrl: `data:image/jpeg;base64,${image.toJPEG(75).toString('base64')}`, ...image.getSize() } };
    page.progress(`内置浏览器正在观察 · 第 ${step + 1} 步`);
    const response = await fetch(`${base}/api/v1/proxy/browser-vision`, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(request), signal: AbortSignal.any([page.signal, AbortSignal.timeout(60_000)]) });
    if (!response.ok) throw Error(`画面识别暂不可用（${response.status}）`);
    const { action } = parseBrowserVisionDecision((await response.json()).result, request);
    if (task.observation && (action.kind === 'type' || action.kind === 'upload')) throw Error('评论观察只允许打开评论或展开回复');
    if (task.observation && action.kind === 'click' && !/^(?:查看|展开|全部|更多|加载更多)?评论(?:\s*\d+)?$|^展开\s*\d*\s*条回复$|^查看更多回复$/.test(action.label.trim())) {
      if (++rejectedCommentClicks > 2) throw Error('评论观察只允许打开评论或展开回复');
      history.push('上次点击被拒绝且未执行。不要点击添加评论、写评论或输入框。重新观察截图：若评论区明确显示暂无评论或还没有评论，返回 done.data {"items":[],"end":true,"empty":true}；若评论区尚未可见，只滚动寻找，不能把未加载当作零条。');
      continue;
    }
    await check();
    if (revision !== page.revision() || JSON.stringify(bounds) !== JSON.stringify(page.bounds())) { history.push('网页或尺寸已变化，重新观察'); continue; }
    if (action.kind === 'blocked') throw Error(action.reason);
    if (action.kind === 'upload' && action.files.some(name => uploaded.has(name) || !Object.hasOwn(task.files ?? {}, name))) throw Error('上传素材不属于当前任务或已上传');
    let point: { x: number; y: number } | undefined;
    if (action.kind === 'done') {
      if (task.observation && !task.observation.accept(action.data)) {
        const point = task.observation.scrollPoint ?? { x: .8, y: .65 };
        await page.input(() => wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(bounds.width * point.x), y: Math.round(bounds.height * point.y), deltaX: 0, deltaY: -Math.round(bounds.height * .55) }));
        history.push('本屏评论已保存；已向下滚动，继续读取新屏，不要重复之前的内容');
        await new Promise(resolve => setTimeout(resolve, 600));
        continue;
      }
      if (!task.commit) {
        if (task.files && Object.keys(task.files).some(name => !uploaded.has(name))) throw Error('仍有任务素材尚未上传');
        return action.data;
      }
      // Validate before requesting permission; stale targets never cause a second commit.
      point = publishPoint(action.data);
    } else if (action.kind === 'click' || action.kind === 'type' || action.kind === 'upload') point = action;
    if (point) {
      const fresh = await wc.capturePage(); await page.check();
      const size = screenshot.getSize();
      if (JSON.stringify(size) !== JSON.stringify(fresh.getSize())) { history.push('画面尺寸变化'); continue; }
      const crop = { x: Math.max(0, Math.round(point.x * size.width) - 40), y: Math.max(0, Math.round(point.y * size.height) - 24), width: 1, height: 1 };
      crop.width = Math.min(80, size.width - crop.x); crop.height = Math.min(48, size.height - crop.y);
      if (!screenshot.crop(crop).toBitmap().equals(fresh.crop(crop).toBitmap())) { history.push('目标画面变化，重新观察'); continue; }
      if (action.kind === 'done') {
        await task.commit!(action.data);
        await check();
        // Permission round-trip can change the page. Fail closed, never retry a committed click.
        const last = await wc.capturePage();
        if (revision !== page.revision() || JSON.stringify(bounds) !== JSON.stringify(page.bounds()) || JSON.stringify(last.getSize()) !== JSON.stringify(size)
          || !fresh.crop(crop).toBitmap().equals(last.crop(crop).toBitmap())) throw Error('提交许可期间页面变化，请核对结果');
      }
    }
    const signature = action.kind === 'click' ? `click:${Math.round(action.x * 100)},${Math.round(action.y * 100)}` : JSON.stringify(action);
    repeats = signature === previous ? repeats + 1 : 0; previous = signature;
    if (repeats >= 3) throw Error('页面连续没有进展，已暂停');
    if (action.kind === 'type') {
      const count = (typed.get(action.field) ?? 0) + 1;
      if (count > 2) throw Error('同一字段重复输入未生效，请人工核对');
      typed.set(action.field, count);
    }
    await page.input(async () => {
      if (point) {
        const x = Math.round(point.x * bounds.width), y = Math.round(point.y * bounds.height);
        const click = () => {
          wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
          wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
        };
        if (action.kind === 'upload') {
          await upload(page, click, action.files.map(name => task.files![name]), check);
          action.files.forEach(name => uploaded.add(name));
        } else click();
        if (action.kind === 'type') { wc.selectAll(); await wc.insertText(request.fields[action.field]); }
      } else if (action.kind === 'scroll') wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(bounds.width / 2), y: Math.round(bounds.height / 2), deltaX: 0, deltaY: Math.round(bounds.height * .6) * (action.direction === 'down' ? -1 : 1) });
    });
    if (action.kind === 'done') return action.data;
    history.push(signature.slice(0, 250));
    await new Promise(resolve => setTimeout(resolve, action.kind === 'wait' ? 1200 : 500));
  }
  throw Error('视觉操作达到步骤上限，请核对页面');
}
