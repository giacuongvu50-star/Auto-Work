import { referenceCropFilter, type ReferenceRegion } from '@gravity/core';
import { app, nativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { runVideoEncoder } from './explainerRender';

export interface VideoReferenceFrame {time:number;path:string;sha256:string;width:number;height:number}
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
function readFrame(path:string) {
  if(statSync(path).size>5*1024*1024)throw Error('参考图超过大小限制');
  const bytes=readFileSync(path),image=nativeImage.createFromBuffer(bytes),{width,height}=image.getSize();
  if(image.isEmpty()||width<256||height<256||width>5760||height>5760||width/height<.4||width/height>2.5)throw Error('参考图无法解码或尺寸不符合要求');
  return {bytes,width,height,sha256:digest(bytes)};
}
/** 从原视频导出纯画面；不把分析界面的时间标签作为参考图发送。 */
export async function prepareReferenceFrames(source:string,dir:string,times:number[],region?:ReferenceRegion):Promise<VideoReferenceFrame[]> {
  const unique=[...new Set(times)];
  if(!unique.length||unique.length>16||unique.some(t=>!Number.isFinite(t)||t<0))throw Error('参考画面时间无效');
  const frames:VideoReferenceFrame[]=[];
  for(const [index,time] of unique.entries()) {
    const name=`reference-${index}.png`,path=join(dir,name);
    await runVideoEncoder(['-i',source,'-ss',String(time),'-frames:v','1','-vf',referenceCropFilter(region)+'scale=1280:1280:force_original_aspect_ratio=decrease,pad=max(512\\,iw):max(512\\,ih):(ow-iw)/2:(oh-ih)/2',name],dir);
    const {width,height,sha256}=readFrame(path);frames.push({time,path,width,height,sha256});
  }
  return frames;
}
export async function readEffectReferenceImages(profileId:string,input:Record<string,unknown>):Promise<string[]|undefined> {
  if((!input.guidedPlanId&&!input.replicaPlanId)||input.guidedReferenceImages===undefined)return undefined; // 兼容已提交的旧批次
  const frames=input.guidedReferenceImages;
  if(!Array.isArray(frames)||!frames.length||frames.length>2)throw Error('参考图记录不完整，请重新整理方案');
  const result:string[]=[];
  for(const frame of frames) {
    if(!frame||typeof frame.path!=='string'||typeof frame.sha256!=='string'||!Number.isFinite(frame.time))throw Error('参考图记录无效');
    const path=await checkedAssetPath(join(app.getPath('userData'),'assets',profileId),frame.path);
    const data=readFrame(path);
    if(data.sha256!==frame.sha256||data.width!==frame.width||data.height!==frame.height)throw Error('参考图已改变，请重新整理方案');
    result.push('data:image/png;base64,'+data.bytes.toString('base64'));
  }
  return result;
}

export async function previousShotFrame(source:string):Promise<string> {
  const dir=mkdtempSync(join(app.getPath('temp'),'gravity-shot-'));
  try {
    await runVideoEncoder(['-sseof','-1','-i',source,'-an','-vf','scale=1280:1280:force_original_aspect_ratio=decrease','-update','1','-q:v','2','tail.jpg'],dir);
    return 'data:image/jpeg;base64,'+readFrame(join(dir,'tail.jpg')).bytes.toString('base64');
  } finally {rmSync(dir,{recursive:true,force:true});}
}
