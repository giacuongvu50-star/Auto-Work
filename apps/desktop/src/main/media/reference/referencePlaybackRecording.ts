import { cleanupReferenceFiles } from '../../research/references/referenceCleanup';
import { BrowserWindow } from 'electron';
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { referencePlaybackWindow } from '../../research/references/creativeReferenceBrowser';
import { referencePlatform } from '../../research/references/referenceBrowserMedia';
import { grantReferenceRecording } from './referenceRecordingPermissions';
import { recorderPageScript, referencePlayerPrepareScript, referencePlayerRestoreScript, referencePlayerStateScript } from './referenceRecorderPage';
import { runVideoEncoder } from '../video/explainerRender';
import { videoEncoderPath } from '../video/videoEncoderPath';

type Rect = { x: number; y: number; width: number; height: number; viewportWidth: number; viewportHeight: number };
export interface PlaybackState { time: number; duration: number; paused: boolean; ended: boolean; seeking: boolean; ready: number; rate: number; muted: boolean; volume: number; rect: Rect }
interface RecordingChunk { chunks: string[]; error: string; frames: number }
export interface RecordedReference {
  filePath: string; duration: number; width: number; height: number; source: string;
  audio: 'reference-tab'; capture: 'continuous-playback'; analysis: 'pending';
}
const pending = new Set<string>();

export function assertContinuousPlayback(state: PlaybackState, previous: number, elapsed: number, duration: number, rect: Rect): void {
  if (!Number.isFinite(state.time) || Math.abs(state.duration - duration) > .1 || state.rate !== 1 || state.muted || state.volume < .99) throw Error('播放速度、声音或视频内容已改变，请重新录制');
  if (state.seeking || state.time < previous - .1 || state.time - previous > elapsed + .5) throw Error('播放发生跳转，未保存为完整参考，请重新录制');
  if (Object.keys(rect).some(k => Math.abs(state.rect[k as keyof Rect] - rect[k as keyof Rect]) > 2)) throw Error('播放器位置或大小已改变，请保持参考窗口不动后重试');
}

/** 解码整个文件，要求实际存在两条可解码轨道及完整时长，不以扩展名判断成功。 */
export function validateRecordedMedia(path: string, duration: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(videoEncoderPath(), ['-hide_banner', '-xerror', '-i', path, '-map', '0:v:0', '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'], { windowsHide: true });
    let output = '', expired = false;
    const timer = setTimeout(() => { expired = true; child.kill(); }, 90_000);
    child.stderr.on('data', data => { output = (output + data).slice(-32_000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      const match = output.match(/Duration: (\d+):(\d+):([\d.]+)/);
      const actual = match ? +match[1] * 3600 + +match[2] * 60 + +match[3] : 0;
      if (expired || code !== 0 || !/Video:/.test(output) || !/Audio:/.test(output) || Math.abs(actual - duration) > .75) reject(Error('录制文件的画面、音轨或时长不完整，请重新录制'));
      else {
        const signal = output.match(/max_volume: (-?[\d.]+|-inf) dB/);
        if (!signal || !Number.isFinite(Number(signal[1])) || Number(signal[1]) < -80) reject(Error('没有录到可听声音，请确认参考页有声音后重试；本次未保存为完整音视频'));
        else resolve();
      }
    });
  });
}

export async function recordReferencePlayback(profile: string, source: string, dir: string, check: () => void): Promise<RecordedReference> {
  const key = profile + ':' + referencePlatform(source);
  if (pending.has(key)) throw Error('这条参考正在录制，请等待完成');
  pending.add(key);
  try {
    const { window, opened } = await referencePlaybackWindow(profile, source, check); check();
    if (opened) throw Error('已打开参考作品。请先播放确认画面与声音，再返回点击“重新读取”。');
    const result = await recordReferenceWindow(window, dir, check); check();
    if (!window.isDestroyed()) window.hide();
    return result;
  } finally { pending.delete(key); }
}

/** 仅捕获指定 Electron 标签页，画面裁到播放器；从未请求麦克风、系统桌面或系统混音。 */
export async function recordReferenceWindow(target: BrowserWindow, dir: string, check: () => void): Promise<RecordedReference> {
  mkdirSync(dir, { recursive: true });
  const raw = join(dir, 'recording.partial.webm'), output = join(dir, 'playback.webm');
  const html = join(dir, 'recorder.html'), nonce = randomUUID();
  let recorder: BrowserWindow | undefined, revoke: (() => void) | undefined, prepared = false, complete = false;
  let bytes = 0;
  const source = target.webContents.getURL();
  const guard = () => { check(); if (target.isDestroyed() || target.webContents.getURL() !== source) throw Error('参考窗口已关闭或切换作品，录制已取消'); if (target.isMinimized()) throw Error('参考窗口已最小化，请保持播放器可见后重新录制'); if (recorder?.isDestroyed()) throw Error('已取消参考录制'); };
  const guarded = async <T>(operation: Promise<T>, timeout = 15_000): Promise<T> => {
    const deadline = Date.now() + timeout;
    let timer: ReturnType<typeof setInterval> | undefined;
    try { return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setInterval(() => { try { guard(); if (Date.now() >= deadline) throw Error('录制准备超时，请确认参考视频正常播放后重试'); } catch (error) { reject(error); } }, 200);
    })]); } finally { clearInterval(timer); }
  };
  const drain = (chunk: RecordingChunk) => {
    if (chunk.error) throw Error(chunk.error);
    for (const encoded of chunk.chunks) {
      if (typeof encoded !== 'string' || encoded.length > 16 * 1024 * 1024) throw Error('录制片段超出限制');
      const buffer = Buffer.from(encoded, 'base64'); bytes += buffer.length;
      if (bytes > 200 * 1024 * 1024) throw Error('录制超过200MB，请选择更短的参考视频');
      appendFileSync(raw, buffer, { mode: 0o600 });
    }
  };
  try {
    guard(); target.show();
    const initial: { duration: number; rect: Rect } = await guarded(target.webContents.executeJavaScript(referencePlayerPrepareScript)); prepared = true; guard();
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; media-src blob:"><title>Gravity · 录制参考视频</title><style>body{font:15px system-ui;padding:20px;line-height:1.6;background:#f5f8fc;color:#23364c}</style><b id="progress">正在准备画面和声音…</b><p>正在录制参考页的连续画面与声音。<br>请保持视频正常播放；关闭此窗口即可取消。</p><script nonce="${nonce}">${recorderPageScript()}</script>`, { mode: 0o600 });
    recorder = new BrowserWindow({ width: 420, height: 210, show: false, resizable: false, webPreferences: { session: target.webContents.session, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
    recorder.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    recorder.webContents.on('will-navigate', event => event.preventDefault());
    recorder.webContents.on('will-redirect', event => event.preventDefault());
    const url = pathToFileURL(html).href;
    revoke = grantReferenceRecording(recorder.webContents, target.webContents, url);
    await guarded(recorder.loadFile(html)); guard();
    const dimensions: { width: number; height: number } = await guarded(recorder.webContents.executeJavaScript(`window.gravityRecorder.prepare(${JSON.stringify(initial.rect)})`, true)); guard();
    // 等待从头的画面完成解码，再启动同一时钟内的音画录制。
    const readyBy = Date.now() + 15_000;
    while (true) {
      guard(); const state: PlaybackState = await target.webContents.executeJavaScript(referencePlayerStateScript);
      if (!state.seeking && state.ready >= 2 && state.time < .1) break;
      if (Date.now() > readyBy) throw Error('视频开头尚未加载，请先完整播放后重试');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    recorder.showInactive();
    await recorder.webContents.executeJavaScript('window.gravityRecorder.start()');
    await guarded(target.webContents.executeJavaScript('window.gravityReferencePlayer.v.play()', true));
    let previous = 0, lastPoll = Date.now(), stalledAt = 0;
    const deadline = Date.now() + (initial.duration + 20) * 1000;
    while (true) {
      await new Promise(resolve => setTimeout(resolve, 200)); guard();
      const state: PlaybackState = await target.webContents.executeJavaScript(referencePlayerStateScript); guard();
      const now = Date.now();
      assertContinuousPlayback(state, previous, (now - lastPoll) / 1000, initial.duration, initial.rect);
      if (!state.ended && (state.paused || state.ready < 3 || state.time <= previous + .001)) stalledAt ||= now; else stalledAt = 0;
      if (stalledAt && now - stalledAt > 1000) throw Error('播放中断或发生缓冲，未保存为完整参考；请等视频加载完成后重试');
      drain(await recorder.webContents.executeJavaScript('window.gravityRecorder.drain()'));
      await recorder.webContents.executeJavaScript(`window.gravityRecorder.progress(${state.time},${initial.duration})`);
      previous = state.time; lastPoll = now;
      if (state.ended) { if (state.time < initial.duration - .3) throw Error('视频提前结束，未取得完整参考'); break; }
      if (now > deadline) throw Error('参考录制超时，请检查平台播放器后重试');
    }
    drain(await recorder.webContents.executeJavaScript('window.gravityRecorder.stop()')); guard();
    if (!bytes) throw Error('没有取得可保存的音视频');
    // MediaRecorder 流没有时长索引，重新封装双轨并建立可寻址的时长信息。
    await runVideoEncoder(['-i', raw, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', output], dir); guard();
    await validateRecordedMedia(output, initial.duration); guard();
    if (statSync(output).size > 200 * 1024 * 1024) throw Error('录制文件超过200MB');
    complete = true;
    return { filePath: output, duration: initial.duration, ...dimensions, source, audio: 'reference-tab', capture: 'continuous-playback', analysis: 'pending' };
  } finally {
    revoke?.();
    if (recorder && !recorder.isDestroyed()) recorder.destroy();
    if (prepared && !target.isDestroyed() && target.webContents.getURL() === source) await target.webContents.executeJavaScript(referencePlayerRestoreScript).catch(() => {});
    await cleanupReferenceFiles([raw, html, ...(!complete ? [output] : [])]);
  }
}
