import { cleanupReferenceFiles } from './referenceCleanup';
import type { BrowserWindow, Session } from 'electron';
import { ReferenceMediaUnavailable } from './referenceMediaUnavailable';
import type { Channel, CreativeKind } from '@gravity/core';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getReferenceWindow } from './platformReferenceSearch';
import { downloadCreativeReference, readPublicReference, mediaExtension, referenceUrl } from './creativeReferenceDownload';
import { publicDouyinPlayer, referencePlatform, referenceReadNavigationAllowed, referenceMediaSnapshotScript, type BrowserMediaSnapshot, type BrowserMediaCandidate } from './referenceBrowserMedia';
import { runVideoEncoder } from '../../media/video/explainerRender';

import { readSessionMedia, sessionMediaUrl } from './referenceSessionDownload';

const targets=new WeakMap<BrowserWindow,{source:string;page:string}>(),locks=new Set<string>();
const limit=200*1024*1024;
const identity=(url:string)=>{const u=new URL(url);return u.origin+u.pathname.replace(/\/$/,'')+(u.hostname==='open.douyin.com'?'?vid='+u.searchParams.get('vid'):'')+(u.searchParams.get('modal_id')?'?modal_id='+u.searchParams.get('modal_id'):'');};
async function loadReferencePage(window:BrowserWindow,url:string,check:()=>void){
  const player=publicDouyinPlayer(url);
  await window.loadURL(player??url);
  check();
  if(!player){
    const resolved=publicDouyinPlayer(window.webContents.getURL());
    if(resolved){await window.loadURL(resolved);check();}
  }
}
async function downloadCandidate(candidate:BrowserMediaCandidate,kind:CreativeKind,page:string,check:()=>void,session:Session,platform:Channel,signal:AbortSignal) {
  const read=async(url:string,max:number)=>{
    if(sessionMediaUrl(url,platform)){
      try{return await readSessionMedia(session,url,platform,page,max,signal);}catch{check();/* 平台会话缓存或传输失败时，仍尝试经过公网校验的独立下载。 */}
    }
    const result=await readPublicReference(url,max,0,page,30000);check();return result;
  };
  const media=await read(candidate.url,limit);check();
  const ext=mediaExtension(media.bytes,kind);if(!ext)throw Error('播放器未返回完整媒体文件');
  if(!candidate.audioUrl)return {...media,ext};
  if(kind!=='video')throw Error('参考媒体类型不一致');
  const audio=await read(candidate.audioUrl,limit-media.bytes.length);check();
  if(!mediaExtension(audio.bytes,'video'))throw Error('音轨未返回完整媒体文件');
  const dir=mkdtempSync(join(tmpdir(),'gravity-reference-tracks-'));
  try{
    writeFileSync(join(dir,'video.mp4'),media.bytes,{mode:0o600});writeFileSync(join(dir,'audio.mp4'),audio.bytes,{mode:0o600});
    await runVideoEncoder(['-i','video.mp4','-i','audio.mp4','-map','0:v:0','-map','1:a:0','-c','copy','-movflags','+faststart','reference.mp4'],dir);check();
    const bytes=readFileSync(join(dir,'reference.mp4'));if(bytes.length>limit)throw Error('参考文件超过大小限制');
    return {...media,bytes,ext:'.mp4'};
  }finally{await cleanupReferenceFiles([dir]);}
}
/** 平台页面走真实加载；仅下载页面已暴露的原媒体，验证、登录由用户手动完成。 */
export async function downloadTaskReference(profile:string,source:string,kind:CreativeKind,check:()=>void) {
  const platform=referencePlatform(source);
  if(!platform){const result=await downloadCreativeReference(source,kind);check();return result;}
  const key=profile+':'+platform;if(locks.has(key))throw Error('这个平台正在读取另一条参考，请稍后重试');
  locks.add(key);let window:BrowserWindow|undefined;
  try{
    check();window=getReferenceWindow(profile,platform,'read',check);
    const previous=targets.get(window);
    if(previous?.source!==source||identity(window.webContents.getURL())!==previous.page){
      targets.delete(window);let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const target=referenceUrl(source);target.protocol='https:';
        await Promise.race([loadReferencePage(window,target.href,check),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{if(!window!.isDestroyed())window!.webContents.stop();reject(Error('参考页面加载超时，请检查网络后重新读取'));},25000);})]);check();
        const page=window.webContents.getURL();
        if(!referenceReadNavigationAllowed(platform,page))throw Error('分享链接跳转到了其他网站，请复制原作品链接');
        targets.set(window,{source,page:identity(page)});
      }finally{if(timer)clearTimeout(timer);}
    }
    const end=Date.now()+30000,attempted=new Set<string>();let segmented=false,failedMedia=false;
    const downloadSignal=AbortSignal.timeout(60000);
    do{
      check();if(window.isDestroyed())throw Error('参考窗口已关闭，请重新读取');
      if(!referenceReadNavigationAllowed(platform,window.webContents.getURL()))throw Error('参考页面已离开原平台，请重新读取');
      let state:BrowserMediaSnapshot;
      try{state=await window.webContents.executeJavaScript(referenceMediaSnapshotScript(platform,kind));}catch{check();if(window.isDestroyed())throw Error('参考窗口已关闭，请重新读取');await new Promise(r=>setTimeout(r,500));continue;}
      check();
      const expected=targets.get(window)!;
      if(identity(state.url)!==expected.page)throw Error('参考窗口已切换作品，请粘贴当前作品链接后重新读取');
      if(/安全验证|完成验证|确认您不是机器人|访问异常|请求过于频繁|拖动.{0,12}滑块|滑动.{0,12}验证/.test(state.text)||state.text.trim()==='验证码')throw Error('平台限制公开读取，请导入该作品的原文件。');
      segmented ||= state.segmented;
      for(const candidate of state.candidates){
        if(attempted.has(candidate.url)||attempted.size>=2)continue;attempted.add(candidate.url);
        try{const media=await downloadCandidate(candidate,kind,state.url,check,window.webContents.session,platform,downloadSignal);check();window.hide();return {...media,title:state.title};}catch{check();failedMedia=true;}
      }
      if(!state.candidates.length&&/扫码登录|登录后.*查看|登录即可|登录后体验完整|注册或登录/.test(state.text))throw Error('平台需要登录才能读取该作品，请导入原文件。');
      if(attempted.size)break;
      await new Promise(resolve=>setTimeout(resolve,500));
    }while(Date.now()<end);
    if(failedMedia)throw new ReferenceMediaUnavailable('已找到作品媒体，但平台未返回可下载的完整文件。请导入该作品的原文件。');
    if(segmented)throw new ReferenceMediaUnavailable('作品使用分段或受保护的播放方式，暂未取得完整视频。请导入原视频文件。');
    throw new ReferenceMediaUnavailable('该作品没有提供可读取的完整媒体，请导入原文件。');
  }catch(error){
    try{check();}catch(ownerError){if(window&&!window.isDestroyed())window.destroy();throw ownerError;}
    if(window&&!window.isDestroyed())window.hide();
    const message=error instanceof Error?error.message:String(error);
    if(/ERR_|net::|loading ['"]https?:/.test(message))throw Error('参考页面暂时未能打开，请检查网络后重新读取；也可以导入原文件。');
    throw error;
  }finally{locks.delete(key);}
}

/** 采样复用的必须是同一条来源，不能仅凭平台相同就读取另一条作品。 */
export async function referencePlaybackWindow(profile:string,source:string,check:()=>void){
 const platform=referencePlatform(source);if(!platform)throw Error('播放画面读取支持抖音、小红书、哔哩哔哩和知乎作品');
 check();const window=getReferenceWindow(profile,platform,'read',check),previous=targets.get(window);
 const opened=previous?.source!==source||identity(window.webContents.getURL())!==previous.page;
 window.show();
 if(opened){
  targets.delete(window);let timer:ReturnType<typeof setTimeout>|undefined;
  try{const url=referenceUrl(source);url.protocol='https:';
   await Promise.race([loadReferencePage(window,url.href,check),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{if(!window.isDestroyed())window.webContents.stop();reject(Error('参考页面加载超时，请重新读取播放画面'));},25000);})]);check();
   if(!referenceReadNavigationAllowed(platform,window.webContents.getURL()))throw Error('分享链接已离开原平台');
   targets.set(window,{source,page:identity(window.webContents.getURL())});
  }finally{if(timer)clearTimeout(timer);}
 }
 return {window,opened};
}
