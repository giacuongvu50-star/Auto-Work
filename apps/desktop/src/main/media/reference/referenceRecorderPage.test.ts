// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { referencePlayerPrepareScript, referencePlayerRestoreScript, referencePlayerStateScript } from './referenceRecorderPage';
function player() {
  document.body.innerHTML = '<video loop></video>';
  const v = document.querySelector('video')!;
  Object.defineProperties(v, { duration: { value: 30 }, readyState: { value: 4 }, currentSrc: { value: 'https://cdn.example/video' } });
  v.pause = vi.fn(); v.scrollIntoView = vi.fn();
  v.getBoundingClientRect = () => ({ x: 10, y: 10, width: 640, height: 360, right: 650, bottom: 370 } as DOMRect);
  v.getClientRects = () => ([v.getBoundingClientRect()] as unknown as DOMRectList);
  window.eval(referencePlayerPrepareScript); return v;
}
afterEach(() => { window.eval(referencePlayerRestoreScript); document.body.innerHTML = ''; });
it('保存真实结束时刻并阻止平台结束回调立即重播，轮询仍得到完整终点', () => {
  const v = player(), replay = vi.fn(() => { v.currentTime = 0; }); v.addEventListener('ended', replay);
  v.currentTime = 30; v.dispatchEvent(new Event('ended'));
  expect(replay).not.toHaveBeenCalled(); v.currentTime = 0;
  expect(window.eval(referencePlayerStateScript)).toMatchObject({ time: 30, duration: 30, ended: true });
});
it('录制时关闭被平台重新打开的循环，结束后恢复原有循环设置与监听', async () => {
  const v = player(); expect(v.loop).toBe(false); v.loop = true;
  await Promise.resolve(); expect(v.loop).toBe(false);
  window.eval(referencePlayerRestoreScript); expect(v.loop).toBe(true);
  const listener = vi.fn(); v.addEventListener('ended', listener); v.dispatchEvent(new Event('ended')); expect(listener).toHaveBeenCalled();
});
