import { BrowserWindow, nativeImage } from 'electron';
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { creativeMotionGeometry, creativeMotionAt, creativeVideoLayout, type CreativePlan } from '@gravity/core';
import { videoEncoderPath } from '../../media/video/videoEncoderPath';

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function creativeMotionHtml(plan: CreativePlan, index: number, data: string) {
  const shot = plan.shots[index], layout = creativeVideoLayout(plan.aspect), dark = plan.palette === 'dark';
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}body{background:${dark ? '#121923' : '#f4f3ee'};color:${dark ? '#f4f7fa' : '#202d36'};font-family:"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
  header{position:absolute;top:30px;left:40px;right:40px;display:flex;justify-content:space-between;font-size:18px;color:${dark ? '#b4c7d6' : '#4b6470'}}
  h1{position:absolute;left:40px;right:40px;top:80px;margin:0;font-size:36px;line-height:1.35;max-height:84px;overflow:hidden;overflow-wrap:anywhere}
  .viewport{position:absolute;left:${layout.media.x}px;top:${layout.media.y}px;width:${layout.media.width}px;height:${layout.media.height}px;overflow:hidden;border-radius:18px;background:${dark ? '#202c39' : '#e4e9e7'};box-shadow:0 12px 28px #0002}
  img{position:absolute;max-width:none;transform-origin:center center}.rim{position:absolute;inset:0;border:1px solid ${dark ? '#ffffff30' : '#1e423329'};border-radius:18px;pointer-events:none}
  p{position:absolute;top:${layout.captionY}px;left:40px;right:40px;margin:0;max-height:${layout.height === 720 ? 75 : 110}px;overflow:hidden;overflow-wrap:anywhere;font-size:24px;line-height:1.45;color:${dark ? '#c3d1dd' : '#3c5360'}}
  .progress{position:absolute;left:40px;bottom:22px;width:640px;height:3px;background:${dark ? '#92cdb2' : '#38745a'};transform-origin:left center}
  </style><body><header><span>${String(index + 1).padStart(2, '0')} / ${String(plan.shots.length).padStart(2, '0')}</span><span>图片素材 · ${shot.motion === 'still' ? '静态呈现' : '画面展示'}</span></header><h1>${escape(shot.heading)}</h1><div class="viewport"><img src="${data}" alt=""><div class="rim"></div></div><p>${escape(shot.caption)}</p><div class="progress"></div></body></html>`;
}

/** 固定帧号截图并流式编码，不落地数百张 PNG，也不依赖浏览器实时动画。 */
export async function renderCreativeMotionClip(options: {
  plan: CreativePlan; index: number; image: string; duration: number; dir: string;
  silent: boolean; check: () => void;
}) {
  const { plan, index, image, duration, dir, silent, check } = options;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 300) throw Error('镜头时长无效');
  check();
  const layout = creativeVideoLayout(plan.aspect), shot = plan.shots[index];
  const size = nativeImage.createFromDataURL(image).getSize();
  const geometry = creativeMotionGeometry({ ...size, viewportWidth: layout.media.width, viewportHeight: layout.media.height, motion: shot.motion, framing: shot.framing });
  const frames = Math.ceil(duration * 25), htmlPath = join(dir, `motion-${index}.html`), output = join(dir, `clip-${index}.mp4`);
  writeFileSync(htmlPath, creativeMotionHtml(plan, index, image), { mode: 0o600 });
  const window = new BrowserWindow({ show: false, width: layout.width, height: layout.height, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  let encoder: ReturnType<typeof spawn> | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let closed: Promise<Error | undefined> | undefined;
  let complete = false, failure: Error | undefined, encoderError = '';
  try {
    await window.loadFile(htmlPath);
    await window.webContents.executeJavaScript('Promise.all([document.fonts.ready,...Array.from(document.images).map(i=>i.decode())])');
    const overflow = await window.webContents.executeJavaScript(`(()=>{for(const e of document.querySelectorAll('h1,p')){let size=parseFloat(getComputedStyle(e).fontSize);while(size>22&&(e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)){e.style.fontSize=--size+'px';}}return Array.from(document.querySelectorAll('h1,p')).some(e=>e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)})()`);
    if (overflow) throw Error('画面文字溢出，请精简制作单后重试');
    // 页面仅接收本地图片与转义文本，执行代码由主进程提供，不使用素材中的脚本。
    await window.webContents.executeJavaScript(`(()=>{const img=document.querySelector('img');Object.assign(img.style,${JSON.stringify({ width: `${geometry.width}px`, height: `${geometry.height}px`, left: `${geometry.x}px` })});})()`);
    encoder = spawn(videoEncoderPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', '25', '-vcodec', 'png', '-i', 'pipe:0',
      ...(silent ? ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'] : ['-i', `voice-${index}.mp3`]),
      '-map', '0:v', '-map', '1:a', '-r', '25', '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-af', 'apad', '-t', String(frames / 25), `clip-${index}.mp4`], { cwd: dir, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const child = encoder;
    child.stderr?.on('data', d => { encoderError = (encoderError + d).slice(-2000); });
    // 返回错误值，避免窗口截图期间子进程失败产生未处理的 Promise rejection。
    closed = new Promise<Error | undefined>(resolve => {
      child.once('error', error => { failure = error; resolve(error); });
      child.once('close', code => { if (code !== 0) failure ??= Error(`视频合成失败：${encoderError || '编码器已退出'}`); resolve(failure); });
    });
    child.stdin!.on('error', error => { failure ??= error; });
    timer = setTimeout(() => { failure = Error('视频合成超时，请缩短镜头后重试'); child.kill(); if (!window.isDestroyed()) window.destroy(); }, 300_000);
    for (let frame = 0; frame < frames; frame++) {
      check(); if (failure) throw failure;
      const progress = frames <= 1 ? 1 : frame / (frames - 1), state = creativeMotionAt(geometry, progress);
      const entrance = shot.motion === 'still' ? 1 : 1 - (1 - Math.min(1, frame / 12)) ** 3;
      await window.webContents.executeJavaScript(`(()=>{const img=document.querySelector('img'),heading=document.querySelector('h1'),box=document.querySelector('.viewport');img.style.top=${JSON.stringify(`${state.y}px`)};img.style.transform=${JSON.stringify(`scale(${state.scale})`)};heading.style.transform=${JSON.stringify(`translateY(${10 * (1 - entrance)}px)`)};heading.style.opacity=${JSON.stringify(String(.45 + .55 * entrance))};box.style.transform=${JSON.stringify(`translateY(${18 * (1 - entrance)}px)`)};document.querySelector('.progress').style.transform=${JSON.stringify(`scaleX(${(index + progress) / plan.shots.length})`)};return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})()`);
      check(); if (failure) throw failure;
      const png = (await window.webContents.capturePage()).resize({ width: layout.width, height: layout.height, quality: 'best' }).toPNG();
      await new Promise<void>((resolve, reject) => child.stdin!.write(png, error => error ? reject(failure ?? error) : resolve()));
    }
    child.stdin!.end();
    const error = await closed; if (error) throw error;
    check(); complete = true;
  } finally {
    if (timer) clearTimeout(timer);
    if (encoder && encoder.exitCode === null && encoder.signalCode === null) encoder.kill();
    if (closed) await closed;
    if (!window.isDestroyed()) window.destroy();
    if (!complete) rmSync(output, { force: true });
  }
}
