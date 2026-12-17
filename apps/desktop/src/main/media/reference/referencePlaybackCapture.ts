import type {BrowserWindow} from 'electron';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {referencePlaybackWindow} from '../../research/references/creativeReferenceBrowser';
import {referencePlatform} from '../../research/references/referenceBrowserMedia';
import {renderCreativeHtml,creativeImageData} from './referenceCreativeRender';
import type {PlaybackReference} from '@gravity/core';
const locks=new Set<string>();
const playerScript=`(()=>{const v=Array.from(document.querySelectorAll('video')).filter(v=>v.getClientRects().length).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];if(!v||v.readyState<2)throw Error('请先在参考窗口播放视频，画面出现后再读取');v.scrollIntoView({block:'center'});return {duration:Number.isFinite(v.duration)?v.duration:0,time:v.currentTime,paused:v.paused};})()`;
export function capturePlaybackFrameScript(time:number):string {
 return `(${seekFrame.toString()})(${JSON.stringify(time)})`;
}
async function seekFrame(time:number){
 const v=Array.from(document.querySelectorAll('video')).filter(v=>v.getClientRects().length).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
 if(!v||v.readyState<2)throw Error('播放器还没有显示画面');
 v.pause();
 if(Math.abs(v.currentTime-time)>.2){
  await new Promise<void>((resolve,reject)=>{const done=()=>{clearTimeout(timer);v.removeEventListener('seeked',done);resolve();};const timer=setTimeout(()=>{v.removeEventListener('seeked',done);reject(Error('视频尚未加载到指定位置'));},5000);v.addEventListener('seeked',done);v.currentTime=time;});
 }
 if(v.readyState<2||Math.abs(v.currentTime-time)>.5)throw Error('未取得指定时间的画面');
 await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
 const rect=v.getBoundingClientRect(),x=Math.max(0,Math.ceil(rect.x)),y=Math.max(0,Math.ceil(rect.y));
 const width=Math.floor(Math.min(innerWidth,rect.right)-x),height=Math.floor(Math.min(innerHeight,rect.bottom)-y);
 if(width<80||height<80)throw Error('播放器可见区域太小，请展开视频后重试');
 return {rect:{x,y,width,height},time:v.currentTime};
}
/** 截取实际解码后显示的播放器区域；不下载流、不处理DRM、不截取页面其他信息。 */
export async function captureReferencePlayback(profile:string,source:string,dir:string,check:()=>void):Promise<PlaybackReference>{
 const platform=referencePlatform(source);if(!platform)throw Error('播放画面读取支持抖音、小红书、哔哩哔哩和知乎作品');
 const key=profile+':'+platform;if(locks.has(key))throw Error('此平台正在读取画面，请稍候');locks.add(key);
 let window:BrowserWindow|undefined,initial:{duration:number;time:number;paused:boolean}|undefined;
 try{
  check();const opened=await referencePlaybackWindow(profile,source,check);window=opened.window;
  if(opened.opened)throw Error('已打开参考作品。请先播放视频，画面出现后再点击“读取播放画面”。');
  const page=window.webContents.getURL();initial=await window.webContents.executeJavaScript(playerScript);check();
  if(initial!.duration>300)throw Error('请使用5分钟以内的参考视频，或先选择较短的作品');
  mkdirSync(dir,{recursive:true});const frames:PlaybackReference['frames']=[];
  const times=initial!.duration?[0,.1,.25,.4,.55,.7,.85,.97].map(f=>Math.min(Math.max(0,initial!.duration-.1),initial!.duration*f)):[initial!.time];
  for(const time of [...new Set(times)]){
   check();if(window.isDestroyed()||window.webContents.getURL()!==page)throw Error('参考页面已变化，请重新读取');
   let shot:{rect:{x:number;y:number;width:number;height:number};time:number};
   try{shot=await window.webContents.executeJavaScript(capturePlaybackFrameScript(time));}catch{check();continue;}
   const capture=await window.webContents.capturePage(shot.rect);check();
   if(capture.isEmpty())continue;const filePath=join(dir,`frame-${frames.length}.png`);
   writeFileSync(filePath,capture.resize({width:640}).toPNG(),{mode:0o600});frames.push({time:shot.time,filePath});
  }
  if(!frames.length)throw Error('未能读取实际播放画面。请确认播放器可见且能播放，再重试。');
  const html=`<html><meta charset="utf-8"><style>body{margin:0;display:grid;grid-template-columns:repeat(4,320px);background:white;color:black;font:20px sans-serif}figure{margin:0;height:420px}img{width:320px;height:380px;object-fit:contain}p{margin:4px}</style><main style="display:contents">${frames.map(f=>`<figure><img src="${creativeImageData(f.filePath)}"><p>${f.time.toFixed(2)} 秒</p></figure>`).join('')}</main></html>`;
  const sheetPath=await renderCreativeHtml(html,dir,'sheet',1280,Math.ceil(frames.length/4)*420);check();window.hide();
  return {version:1,duration:initial!.duration,frames,sheetPath};
 }finally{
  if(window&&!window.isDestroyed()&&initial){await window.webContents.executeJavaScript(`(()=>{const v=Array.from(document.querySelectorAll('video')).filter(v=>v.getClientRects().length).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];if(v){v.currentTime=${JSON.stringify(initial.time)};v.pause();}})()`).catch(()=>{});}
  locks.delete(key);
 }
}
