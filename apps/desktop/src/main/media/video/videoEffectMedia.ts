import { app } from 'electron';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { referenceCropFilter, parseReferenceRegion, type ReferenceRegion, type VideoEffectSelection } from '@gravity/core';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { runVideoEncoder } from './explainerRender';
import { creativeImageData, renderCreativeHtml, videoDuration } from '../reference/referenceCreativeRender';

export const videoEffectHash=(path:string)=>createHash('sha256').update(readFileSync(path)).digest('hex');
export async function prepareEffectClip(path:string,dir:string,selection:VideoEffectSelection) {
  const duration=await videoDuration(path);
  if(selection.end>duration+.05)throw Error('选择的片段超过视频长度，请重新选择');
  // 保留主体比例；只对超宽/超高片段补边，使两边至少288px，符合H3输入规格。
  const filter=referenceCropFilter(selection.region)+'scale=720:720:force_original_aspect_ratio=decrease,crop=trunc(iw/2)*2:trunc(ih/2)*2,pad=max(288\\,iw):max(288\\,ih):(ow-iw)/2:(oh-ih)/2';
  await runVideoEncoder(['-i',path,'-ss',String(selection.start),'-t',String(selection.end-selection.start),'-an','-vf',filter,'-r','24','-c:v','libx264','-preset','fast','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart','effect-reference.mp4'],dir);
  const clip=join(dir,'effect-reference.mp4'),actual=await videoDuration(clip);
  if(actual<2||actual>6.1||Math.abs(actual-(selection.end-selection.start))>.15||statSync(clip).size>20*1024*1024)throw Error('参考片段未通过时长或大小校验，请重新选择');
  return {path:clip,sha256:videoEffectHash(clip),duration:actual};
}
/** 只有主进程创建的任务可传入这些字段；执行时再次校验所有权与摘要。 */
export async function readEffectReference(profileId:string,input:Record<string,unknown>):Promise<string|undefined> {
  if(!input.guidedPlanId&&!input.replicaPlanId)return undefined;
  if(typeof input.guidedReferencePath!=='string'||typeof input.guidedReferenceHash!=='string')throw Error('此方案缺少实际参考片段，请重新确认效果');
  const path=await checkedAssetPath(join(app.getPath('userData'),'assets',profileId),input.guidedReferencePath);
  if(statSync(path).size>20*1024*1024||videoEffectHash(path)!==input.guidedReferenceHash)throw Error('参考片段已改变，不能按旧方案生成');
  return 'data:video/mp4;base64,'+readFileSync(path).toString('base64');
}
export async function effectComparisonSheet(reference:{path:string;time:number}[],sample:{path:string;time:number}[],dir:string) {
  const select=(frames:typeof reference)=>Array.from({length:8},(_,i)=>frames[Math.round(i*(frames.length-1)/7)]);
  if(!reference.length||!sample.length)throw Error('缺少可对照的画面');
  const sections=[...select(reference).map(f=>({...f,label:'参考'})),...select(sample).map(f=>({...f,label:'试片'}))].map(f=>`<section><img src="${creativeImageData(f.path)}"><div>${f.label} ${f.time.toFixed(2)} 秒</div></section>`).join('');
  const path=await renderCreativeHtml(`<html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline'"><style>body{margin:0;display:grid;grid-template-columns:repeat(4,400px);background:#fff;color:#111;font:20px sans-serif}section{height:260px}img{width:400px;height:230px;object-fit:contain}</style>${sections}</html>`,dir,'comparison',1600,1040);
  return creativeImageData(path);
}

/** A derivative for observations only; retains source time and the original audio track. */
export async function prepareReferenceRegion(source:string,dir:string,region?:ReferenceRegion):Promise<string> {
  if(!parseReferenceRegion(region))return source;
  const name='reference-region.mp4';
  await runVideoEncoder(['-i',source,'-map','0:v:0','-map','0:a:0?','-vf',referenceCropFilter(region)+'scale=1280:1280:force_original_aspect_ratio=decrease,crop=trunc(iw/2)*2:trunc(ih/2)*2','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',name],dir);
  const target=join(dir,name);
  if(Math.abs(await videoDuration(target)-await videoDuration(source))>.15)throw Error('选区视频未完整保存');
  return target;
}
