import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runVisualBrowser, type VisualTask } from './visualBrowser';
import type { BrowserVisionRequest } from '../../../../packages/core/src/platforms/browser/browser-vision';
const viewport = { scale: 1, offsetX: 0, offsetY: 0, pageX: 0, pageY: 0, clientWidth: 1000, clientHeight: 800 };
let debug: any, tabs: any;
const task: VisualTask = { goal: '读取数据', mode: 'read', origins: ['https://creator.xiaohongshu.com'] };
beforeEach(() => {
  vi.useFakeTimers();
  debug = { attach: vi.fn(async () => {}), detach: vi.fn(async () => {}), onEvent: { addListener: vi.fn(), removeListener: vi.fn() },
    sendCommand: vi.fn(async (_: unknown, method: string) => method === 'Page.getLayoutMetrics' ? { cssVisualViewport: { ...viewport } } : method === 'Page.captureScreenshot' ? { data: 'AAAA' } : {}) };
  tabs = { get: vi.fn(async () => ({ url: 'https://creator.xiaohongshu.com/new/home' })) };
  vi.stubGlobal('chrome', { debugger: debug, tabs });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('observes again after scrolling and never reads DOM to decide', async () => {
  let n = 0;
  const planner = vi.fn(async (r: BrowserVisionRequest) => ({ frame: r.frame, action: ++n === 1 ? { kind: 'scroll' as const, direction: 'down' as const } : { kind: 'done' as const, data: { followers: '1.2万' } } }));
  const result = runVisualBrowser(1, task, planner);
  await vi.runAllTimersAsync();
  expect(await result).toEqual({ followers: '1.2万' });
  expect(planner).toHaveBeenCalledTimes(2);
  const methods = debug.sendCommand.mock.calls.map((c: any[]) => c[1]);
  expect(methods.filter((m: string) => m === 'Page.captureScreenshot')).toHaveLength(2);
  expect(methods.some((m: string) => /Runtime|DOM\./.test(m))).toBe(false);
  expect(debug.detach).toHaveBeenCalledTimes(1);
});
it('scales normalized coordinates to CSS pixels and only inserts bound text', async () => {
  let n = 0;
  const result = runVisualBrowser(1, { ...task, mode: 'edit', fields: { title: '原样填写' } }, async r => ({ frame: r.frame,
    action: ++n === 1 ? { kind: 'type', x: .2, y: .3, label: '标题', field: 'title' } : { kind: 'done', data: {} } }));
  await vi.runAllTimersAsync(); await result;
  expect(debug.sendCommand).toHaveBeenCalledWith({ tabId: 1 }, 'Input.dispatchMouseEvent', expect.objectContaining({ x: 200, y: 240 }));
  expect(debug.sendCommand).toHaveBeenCalledWith({ tabId: 1 }, 'Input.insertText', { text: '原样填写' });
});
it('leaving allowed site invalidates decision and detaches', async () => {
  await expect(runVisualBrowser(1, task, async r => {
    tabs.get.mockResolvedValue({ url: 'https://evil.test' });
    return { frame: r.frame, action: { kind: 'done', data: {} } };
  })).rejects.toThrow('允许的网站');
  expect(debug.detach).toHaveBeenCalledTimes(1);
});
it('rejects stale frame without input', async () => {
  await expect(runVisualBrowser(1, task, async () => ({ frame: 'old', action: { kind: 'done', data: {} } }))).rejects.toThrow('截图');
  expect(debug.sendCommand.mock.calls.some((c: any[]) => c[1].startsWith('Input.'))).toBe(false);
});
it('stops repeated non-progress and releases browser', async () => {
  const pending = runVisualBrowser(1, task, async r => ({ frame: r.frame, action: { kind: 'wait' } }));
  const assertion = expect(pending).rejects.toThrow('没有进展');
  await vi.runAllTimersAsync(); await assertion;
  expect(debug.detach).toHaveBeenCalledTimes(1);
});
it('cancellation while model is running prevents click', async () => {
  const controller = new AbortController();
  await expect(runVisualBrowser(1, { ...task, mode: 'edit', signal: controller.signal }, async r => {
    controller.abort(); return { frame: r.frame, action: { kind: 'click', x: .5, y: .5, label: '编辑' } };
  })).rejects.toThrow('取消');
  expect(debug.sendCommand.mock.calls.some((c: any[]) => c[1].startsWith('Input.'))).toBe(false);
});
it('rechecks identity after model decision', async () => {
  const verify = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('账号不一致'));
  await expect(runVisualBrowser(1, { ...task, verify }, async r => ({ frame: r.frame, action: { kind: 'done', data: {} } }))).rejects.toThrow('账号不一致');
});
it('uploads only task files through the chooser opened by the visual click', async () => {
  let listener: any;
  debug.onEvent.addListener.mockImplementation((fn: unknown) => { listener = fn; });
  const base = debug.sendCommand.getMockImplementation();
  debug.sendCommand.mockImplementation(async (target: any, method: string, params: any) => {
    if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') listener?.(target, 'Page.fileChooserOpened', { backendNodeId: 42 });
    return base(target, method, params);
  });
  let n = 0;
  const result = runVisualBrowser(1, { ...task, mode: 'edit', files: { 'media-0.png': '/tmp/approved.png' } }, async r => ({ frame: r.frame,
    action: ++n === 1 ? { kind: 'upload', x: .5, y: .4, label: '上传图片', files: ['media-0.png'] } : { kind: 'done', data: {} } }));
  await vi.runAllTimersAsync(); await result;
  expect(debug.sendCommand).toHaveBeenCalledWith({ tabId: 1 }, 'DOM.setFileInputFiles', { backendNodeId: 42, files: ['/tmp/approved.png'] });
  expect(debug.onEvent.removeListener).toHaveBeenCalledWith(listener);
});

it('stops repeated clicks despite changing screenshot bytes and labels', async () => {
  let n = 0, captures = 0;
  const base = debug.sendCommand.getMockImplementation();
  debug.sendCommand.mockImplementation(async (target: unknown, method: string) => method === 'Page.captureScreenshot' ? { data: String(Math.floor(captures++ / 2)) } : base(target, method));
  const pending = runVisualBrowser(1, { ...task, mode: 'edit' }, async r => {
    n += 2;
    return { frame: r.frame, action: { kind: 'click', x: .3, y: .2, label: '标题' + n } };
  });
  const assertion = expect(pending).rejects.toThrow('连续点击');
  await vi.runAllTimersAsync(); await assertion;
});
it('limits repeated replacement of one field even when other actions intervene', async () => {
  let n = 0;
  const pending = runVisualBrowser(1, { ...task, mode: 'edit', fields: { title: '标题' } }, async r => ({ frame: r.frame,
    action: ++n % 2 ? { kind: 'type', x: .2, y: .3, field: 'title', label: '标题' } : { kind: 'wait' } }));
  const assertion = expect(pending).rejects.toThrow('两次输入');
  await vi.runAllTimersAsync(); await assertion;
  expect(debug.sendCommand.mock.calls.filter((c: unknown[]) => c[1] === 'Input.insertText')).toHaveLength(2);
});
