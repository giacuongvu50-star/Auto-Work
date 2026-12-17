import { expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ BrowserWindow: vi.fn() }));
vi.mock('../../research/references/creativeReferenceBrowser', () => ({ referencePlaybackWindow: vi.fn() }));
vi.mock('../video/explainerRender', () => ({ runVideoEncoder: vi.fn() }));
import { assertContinuousPlayback, type PlaybackState } from './referencePlaybackRecording';
const rect = { x: 10, y: 30, width: 640, height: 360, viewportWidth: 800, viewportHeight: 600 };
const state: PlaybackState = { time: 2, duration: 30, paused: false, ended: false, seeking: false, ready: 4, rate: 1, muted: false, volume: 1, rect };
it('接受正常时间推进，允许平台像素取整误差', () => {
  expect(() => assertContinuousPlayback({ ...state, rect: { ...rect, x: 11 } }, 1.8, .2, 30, rect)).not.toThrow();
});
it.each([{ time: 8 }, { time: 1 }, { seeking: true }])('跳播或拖动进度不算完整播放：%j', change => {
  expect(() => assertContinuousPlayback({ ...state, ...change }, 1.8, .2, 30, rect)).toThrow('跳转');
});
it.each([{ duration: 40 }, { rate: 2 }, { muted: true }, { volume: .1 }, { time: NaN }])('拒绝媒体、速度或声音改变：%j', change => {
  expect(() => assertContinuousPlayback({ ...state, ...change }, 1.8, .2, 30, rect)).toThrow('已改变');
});
it('窗口变化立即中断，避免错位录到页面其他内容', () => {
  expect(() => assertContinuousPlayback({ ...state, rect: { ...rect, viewportWidth: 1000 } }, 1.8, .2, 30, rect)).toThrow('位置或大小');
});
