import { createHash } from 'node:crypto';
import { BrowserWindow, nativeImage } from 'electron';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { videoEncoderPath } from '../video/videoEncoderPath';
import type { CreativePlan } from '@gravity/core';
import { runVideoEncoder } from '../video/explainerRender';
import { synthesizeNarration } from '../video/explainerSpeech';
import { renderCreativeMotionClip } from '../../creative/drafts/creativeMotionRender';

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export async function renderCreativeHtml(html: string, dir: string, name: string, width: number, height: number): Promise<string> {
  const path = join(dir, name + '.html'); writeFileSync(path, html, { mode: 0o600 });
  const w = new BrowserWindow({ show: false, width, height, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  try {
    await w.loadFile(path);
    await w.webContents.executeJavaScript('Promise.all([document.fonts.ready,...Array.from(document.images).map(i=>i.decode())]).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
    // 先缩到仍可读的字号；无法容纳时明确失败，绝不裁掉文案后假装成功。
    await w.webContents.executeJavaScript(`for(const e of document.querySelectorAll('h1,h2,p')){let size=parseFloat(getComputedStyle(e).fontSize);const min=e.tagName==='H1'?32:e.tagName==='H2'?26:22;while(size>min&&(e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)){size-=1;e.style.fontSize=size+'px';}}`);
    const overflow = await w.webContents.executeJavaScript('Array.from(document.querySelectorAll("main,figure,h1,h2,p")).some(e=>e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)');
    if (overflow) throw new Error('画面文字溢出，请精简制作单后重试');
    const output = join(dir, name + '.png'); writeFileSync(output, (await w.webContents.capturePage()).resize({width,height,quality:'best'}).toPNG()); return output;
  } finally { w.destroy(); }
}
export function creativeImageData(path: string): string {
  const image = nativeImage.createFromBuffer(readFileSync(path));
  if (image.isEmpty()) throw new Error('素材图片无法解码');
  return image.resize({ width: Math.min(1600, image.getSize().width) }).toDataURL();
}
export async function videoDuration(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(videoEncoderPath(), ['-hide_banner', '-i', path], { windowsHide: true });
    let output = ''; const timer = setTimeout(() => child.kill(), 15000);
    child.stderr.on('data', d => { output = (output + d).slice(-16000); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', () => { clearTimeout(timer); const m = output.match(/Duration: (\d+):(\d+):([\d.]+)/); const seconds = m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; seconds > 0 && seconds <= 300 ? resolve(seconds) : reject(new Error('请选择不超过5分钟、包含有效时长的视频')); });
  });
}
export async function sampleCreativeMedia(path: string, type: 'image' | 'video', dir: string, name: string): Promise<{ data: string; times: number[] }> {
  if (type === 'image') return { data: creativeImageData(path), times: [] };
  const d = await videoDuration(path);
  const times = [...new Set([0, Math.min(.5,d*.1), Math.min(1,d*.2), Math.min(2,d*.3), d*.4, d*.6, d*.8, d*.95])].sort((a,b)=>a-b);
  const frames: string[] = [];
  for (let i = 0; i < times.length; i++) {
    await runVideoEncoder(['-ss', String(times[i]), '-i', path, '-frames:v', '1', '-vf', 'scale=320:400:force_original_aspect_ratio=decrease,pad=320:400:(ow-iw)/2:(oh-ih)/2', `${name}-${i}.png`], dir);
    frames.push(`<section><img src="${creativeImageData(join(dir, `${name}-${i}.png`))}"><p>${times[i].toFixed(2)} 秒</p></section>`);
  }
  const sheet = await renderCreativeHtml(`<html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{margin:0;display:grid;grid-template-columns:repeat(4,320px);background:#fff;font:20px sans-serif}section{height:450px}img{width:320px;height:400px}p{margin:8px}</style>${frames.join('')}</html>`, dir, name + '-sheet', 1280, 900);
  return { data: creativeImageData(sheet), times };
}
function framedImage(data: string, framing?: 'full' | 'top' | 'middle'): string {
  if(!framing||framing==='full')return data;
  const image=nativeImage.createFromDataURL(data),size=image.getSize();
  return image.crop({x:0,y:framing==='middle'?Math.round(size.height/3):0,width:size.width,height:Math.max(1,Math.round(size.height/3))}).toDataURL();
}
export function creativeFrameHtml(plan: CreativePlan, images: string[], headings: string[], captions: string[], video: boolean): string {
  const dark = plan.palette === 'dark', paired = !video && images.length > 1;
  const widePair = paired && images.every(data => { const size = nativeImage.createFromDataURL(data).getSize(); return size.width > size.height * 1.3; });
  const visual = paired ? images.map((data,i)=>`<figure><h2>${escape(headings[i])}</h2><img src="${data}" alt=""><p>${escape(captions[i])}</p></figure>`).join('') : images.map(data=>`<img src="${data}" alt="">`).join('');
  return `<html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>
  *{box-sizing:border-box}body{margin:0;background:${dark?'#181723':'#faf8f3'};color:${dark?'#faf8ff':'#252230'};font-family:"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif}main{height:100vh;padding:44px;display:flex;flex-direction:column;gap:24px}h1{font-size:${paired?56:48}px;line-height:1.35;margin:0;max-height:160px;overflow:hidden;overflow-wrap:anywhere}h2{font-size:30px;line-height:1.35;margin:0;max-height:130px;overflow:hidden;overflow-wrap:anywhere}p{font-size:27px;line-height:1.5;margin:0;max-height:128px;overflow:hidden;overflow-wrap:anywhere}.visual{flex:1;min-height:0;display:grid;grid-auto-rows:minmax(0,1fr);grid-template-columns:repeat(${plan.layout==='split'&&paired&&!widePair?2:1},minmax(0,1fr));gap:16px}.visual img{width:100%;height:100%;min-height:0;object-fit:contain}figure{margin:0;display:flex;flex-direction:column;min-height:0;gap:16px}figure img{flex:1;min-height:140px;height:0}figure p{font-size:24px;max-height:160px;flex-shrink:0}figure h2{flex-shrink:0}main>h1,main>p,footer{flex-shrink:0}footer{font-size:17px;opacity:.8}</style>
  <main><h1>${escape(paired?plan.title:headings[0])}</h1><div class="visual">${visual}</div>${paired?'':`<p>${captions.map(escape).join(' · ')}</p>`}</main></html>`;
}
/** Each carousel page is a standalone file; the cover has its own visual hierarchy. */
export function creativeImagePageHtml(plan:CreativePlan,index:number,data:string):string {
  const shot=plan.shots[index],cover=shot.role==='cover';
  const css=cover
    ? `main{padding:64px;gap:36px}h1{font-size:76px;line-height:1.35;max-height:290px;letter-spacing:-2px;font-weight:800}main>p{font-size:32px;line-height:1.45;max-height:150px}.visual{padding:24px;background:${plan.palette==='dark'?'#272533':'#ede9df'};border-radius:28px}.visual img{border-radius:14px}footer{margin-top:auto;font-size:20px}`
    : `main{padding:48px;gap:30px}h1{font-size:52px;max-height:180px}.visual{padding:16px;background:${plan.palette==='dark'?'#23212e':'#fff'};border-radius:16px}main>p{font-size:30px;max-height:150px}footer{font-size:20px}`;
  return creativeFrameHtml({...plan,layout:'hero'},[data],[shot.heading],[shot.caption],false)
    .replace('</style>',css+'</style>')
    .replace('<main>',`<main data-page-role="${cover?'cover':'content'}">`)
    .replace('</main>',`<footer>${String(index+1).padStart(2,'0')} / ${String(plan.shots.length).padStart(2,'0')}</footer></main>`);
}
/** 图片草稿与正式成品共用排版；此入口没有配音、模型或视频额度调用。 */
export async function renderReferenceImage(plan: CreativePlan, materials: Map<string, { path: string; type: 'image' | 'video' }>, dir: string, check: () => void) {
  const images = await loadCreativeImages(materials, dir, check);
  check();
  if(plan.imageDelivery){
    if(plan.shots.length!==plan.imageDelivery.count)throw Error('图片页数与交付要求不一致');
    const filePaths:string[]=[];
    for(const [index,shot] of plan.shots.entries()){
      check();
      const html=creativeImagePageHtml(plan,index,framedImage(images.get(shot.assetId)!,shot.framing));
      filePaths.push(await renderCreativeHtml(html,dir,`image-${String(index+1).padStart(2,'0')}`,900,1200));
    }
    check();return {filePath:filePaths[0],filePaths,durationSec:0};
  }
  const filePath = await renderCreativeHtml(creativeFrameHtml(plan, plan.shots.map(s=>framedImage(images.get(s.assetId)!,s.framing)), plan.shots.map(s=>s.heading), plan.shots.map(s=>s.caption), false),dir,'image',900,1200);
  check(); return { filePath, durationSec: 0 };

}
async function loadCreativeImages(materials: Map<string, { path: string; type: 'image' | 'video' }>, dir: string, check: () => void) {
  const images = new Map<string,string>();
  for (const [id, item] of materials) {
    check();
    if (item.type === 'image') images.set(id, creativeImageData(item.path));
    else { await runVideoEncoder(['-i', item.path, '-frames:v','1','-vf','scale=720:-2',`${id}.png`], dir); images.set(id, creativeImageData(join(dir,`${id}.png`))); }
  }
  return images;
}
export async function renderReferenceCreative(plan: CreativePlan, materials: Map<string, { path: string; type: 'image' | 'video' }>, kind: 'image' | 'video', dir: string, key: string, check: () => void, speechService: typeof synthesizeNarration = synthesizeNarration, silent = false) {
  if (kind === 'image') return renderReferenceImage(plan, materials, dir, check);
  const images = await loadCreativeImages(materials, dir, check);
  check();
  const videoHeight=plan.aspect==='square'?720:1280;
  const mediaHeight=videoHeight===720?380:780;
  const mediaY=videoHeight===720?160:220;
  const frames:string[]=[];
  for(const [i,shot] of plan.shots.entries()){
    check();frames.push(materials.get(shot.assetId)!.type === 'image' ? '' : await renderCreativeHtml(creativeFrameHtml(plan,[framedImage(images.get(shot.assetId)!,shot.framing)],[shot.heading],[shot.caption],true),dir,`frame-${i}`,720,videoHeight));
  }
  const cacheDir=join(dirname(dir),'creative-audio-cache');mkdirSync(cacheDir,{recursive:true});
  let durationSec = 0;
  for (const [i, shot] of plan.shots.entries()) {
    check();
    const cacheId=createHash('sha256').update('female-v1:'+shot.narration).digest('hex');
    const audioPath=join(cacheDir,cacheId+'.mp3'),metaPath=join(cacheDir,cacheId+'.json');
    let speech:Awaited<ReturnType<typeof synthesizeNarration>>|undefined;
    if(!silent&&existsSync(audioPath)&&existsSync(metaPath))try{
      const meta=JSON.parse(readFileSync(metaPath,'utf8')),audio=readFileSync(audioPath);
      if(meta.sha256===createHash('sha256').update(audio).digest('hex')&&Number.isFinite(meta.duration)&&meta.duration>0)speech={audio,duration:meta.duration};
    }catch{/* 缓存损坏时重新请求，不误用不匹配音轨。 */}
    if(!silent&&!speech){
      speech=await speechService(key,shot.narration,'female');check();
      writeFileSync(audioPath,speech.audio,{mode:0o600});
      writeFileSync(metaPath,JSON.stringify({duration:speech.duration,sha256:createHash('sha256').update(speech.audio).digest('hex')}),{mode:0o600});
    }
    check();if(speech)writeFileSync(join(dir,`voice-${i}.mp3`),speech.audio);
    const frame=frames[i];
    const material = materials.get(shot.assetId)!;
    const length = Math.ceil(Math.max(shot.durationSec, (speech?.duration??0)+.15)*25)/25; durationSec += length;
    if (material.type === 'image') {
      await renderCreativeMotionClip({ plan, index: i, image: images.get(shot.assetId)!, duration: length, dir, silent, check });
      continue;
    }
    const inputs = ['-loop','1','-i',frame,...(silent?['-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=44100']:['-i',`voice-${i}.mp3`])];
    // 保留自有视频的运动；上下标题、字幕为独立排字层。
    const filter = material.type === 'video' ? ['-stream_loop','-1','-i',material.path,'-filter_complex',`[2:v]${shot.framing&&shot.framing!=='full'?`crop=iw:ih/3:0:${shot.framing==='middle'?'ih/3':'0'},`:''}scale=632:${mediaHeight}:force_original_aspect_ratio=decrease,pad=632:${mediaHeight}:(ow-iw)/2:(oh-ih)/2[media];[0:v][media]overlay=44:${mediaY}[out]`,'-map','[out]','-map','1:a'] : ['-map','0:v','-map','1:a'];
    await runVideoEncoder([...inputs,...filter,'-r','25','-c:v','libx264','-preset','fast','-pix_fmt','yuv420p','-c:a','aac','-af','apad','-t',String(length),`clip-${i}.mp4`],dir);
  }
  writeFileSync(join(dir,'clips.txt'),plan.shots.map((_,i)=>`file 'clip-${i}.mp4'`).join('\n'));
  await runVideoEncoder(['-f','concat','-safe','1','-i','clips.txt','-c','copy','-movflags','+faststart','video.mp4'],dir);
  check();
  // 预览使用 Electron 能播放的格式；平台成片仍保留 H.264，预览失败不丢成片。
  let previewPath:string|undefined;
  try {await runVideoEncoder(['-i','video.mp4','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','0','-crf','35','-c:a','libopus','preview.webm'],dir);previewPath=join(dir,'preview.webm');}catch{/* 成片可通过系统播放器查看 */}
  check(); return { filePath:join(dir,'video.mp4'),durationSec,previewPath };
}
