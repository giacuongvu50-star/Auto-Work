import { createHash, randomUUID } from 'node:crypto';
import { imageInputIssue } from '@gravity/core';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { deleteManagedAsset } from '../../assets/library/assetDelete';
import { retainJobs, unusedReferenceSnapshots } from '../../jobRetention';

export type MediaJobKind = 'image' | 'video' | 'explain';
export interface MediaResult { ok:boolean; assetId?:string; contentId?:string; filePath?:string; mimeType?:string; placeholder?:boolean; notice?:string; error?:string; qualityRejected?:boolean; durationSec?:number; previewToken?:string }
export interface MediaPage { excluded?:boolean; index:number; input:Record<string,unknown>; stage?:string; stageAt?:number; state:'queued'|'running'|'succeeded'|'failed'|'interrupted'; result?:MediaResult }
export interface MediaJob { billingRoundId?:string; id:string; profileId:string; taskId:string; variantId:string; kind:MediaJobKind; scope?:string; baseJobId?:string; sampleIndex?:number; sampleApproved?:boolean; fingerprint:string; state:'queued'|'running'|'succeeded'|'partial'|'failed'|'paused'|'interrupted'|'cancelled'; pages:MediaPage[]; createdAt:number; updatedAt:number; message?:string }
export interface MediaJobRequest { billingRoundId?:string; replaceAll?:boolean; taskId:string; variantId:string; kind:MediaJobKind; scope?:string; baseJobId?:string; sampleIndex?:number; pages:{index:number;input:Record<string,unknown>}[] }
interface Dependencies {
 file:string;
 profile:()=>string|null;
 execute:(job:MediaJob,page:MediaPage)=>Promise<MediaResult>;
 changed:()=>void;
}
/** Durable execution belongs to the main process, never to a mounted editor. */
export class MediaQueue {
 private jobs:MediaJob[]=[];
 private processing=false;
 private recoveryError='';
 private progressTimer: ReturnType<typeof setTimeout> | undefined;
 constructor(private deps:Dependencies) {
  if(existsSync(deps.file)) {
   try {
   const data=JSON.parse(readFileSync(deps.file,'utf8'));
   if(!Array.isArray(data)||data.some(j=>!j || typeof j.id!=='string' || typeof j.profileId!=='string' || !Array.isArray(j.pages))) throw new Error('生成任务记录损坏，请保留文件并联系支持');
   this.jobs=data;
   // Older partial rework batches used a synthetic failure for pages the user did not select.
   for(const job of this.jobs) for(const page of job.pages) {
    if(job.baseJobId && page.state==='failed' && page.result?.error==='本轮未选择生成，可选中此页后重做。')page.excluded=true;
   }

   for(const job of this.jobs) if(['partial','failed','paused','interrupted'].includes(job.state) && job.pages.some(page=>page.excluded) && job.pages.every(page=>page.excluded || page.state==='succeeded')){job.state='succeeded';job.message=undefined;}
   for(const job of this.jobs) if(['queued','running'].includes(job.state)||job.pages.some(page=>page.state==='running')) {
    if(job.state!=='cancelled')job.state='interrupted'; job.message='应用曾中断，请核对已保存结果后继续未完成项。';
    for(const page of job.pages) if(page.state==='running')page.state='interrupted';
   }
   this.save();
   } catch(error) {
    // Preserve unreadable records for recovery without preventing the app from opening.
    writeFileSync(deps.file+`.damaged-${Date.now()}`,readFileSync(deps.file),{mode:0o600});
    this.jobs=[];
    this.recoveryError='生成任务记录损坏，已保留备份。请恢复记录后再生成，避免重复计费。';
    console.error("Media queue records could not be restored", error);
   }
  }
 }
 private save() {
  clearTimeout(this.progressTimer); this.progressTimer=undefined;
  const {kept,removed}=retainJobs(this.jobs); this.jobs=kept;
  mkdirSync(dirname(this.deps.file),{recursive:true});
  const temp=this.deps.file+'.tmp';
  writeFileSync(temp,JSON.stringify(this.jobs),{mode:0o600}); renameSync(temp,this.deps.file);
  // 先持久化保留集合，再清理不被任何保留任务引用的快照。
  for(const path of unusedReferenceSnapshots(kept,removed)) {
   try { deleteManagedAsset(join(dirname(this.deps.file),'media-references'),path); } catch { /* 清理失败保留文件 */ }
  }
  this.deps.changed();
 }
 interrupt() { for(const job of this.jobs)if(['queued','running'].includes(job.state)){job.state='interrupted';job.message='登录会话已结束，请重新登录后核对并继续';job.updatedAt=Date.now();}this.save(); }
 list(profileId:string) { if(this.recoveryError)throw new Error(this.recoveryError); return structuredClone(this.jobs.filter(job=>job.profileId===profileId)); }
 hasRunning() { return this.jobs.some(job=>job.pages.some(page=>page.state==='running')); }
 progress(profileId:string,id:string,message:string) { const job=this.owned(profileId,id);job.message=message;const page=job.pages.find(p=>p.state==='running');if(page){page.stage=message;page.stageAt=Date.now();}job.updatedAt=Date.now();
  if(!this.progressTimer){this.progressTimer=setTimeout(()=>{try{this.save();}catch{this.recoveryError='生成进度无法保存，请检查磁盘后重启。';this.deps.changed();}},250);this.progressTimer.unref?.();}
 }
 checkpoint(profileId:string,id:string,index:number,patch:Record<string,unknown>) {
  const job=this.owned(profileId,id),page=job.pages.find(p=>p.index===index);
  if(!page||page.state!=='running')throw Error('当前步骤已停止，不能保存检查点');
  if(JSON.stringify(patch).length>300000)throw Error('检查点内容过大');
  page.input={...page.input,...structuredClone(patch)};job.updatedAt=Date.now();this.save();
 }
 start(profileId:string,request:MediaJobRequest):MediaJob {
  if(this.recoveryError)throw new Error(this.recoveryError);
  if(profileId!==this.deps.profile())throw new Error('工作空间已切换，请重新打开任务');
  if(!['image','video','explain'].includes(request.kind)||!request.taskId||!request.variantId||!Array.isArray(request.pages)||request.pages.length<1||request.pages.length>9
   || (request.scope!==undefined && (typeof request.scope!=='string'||request.scope.length>1000))
   ||request.pages.some(page=>!Number.isInteger(page.index)||page.index<0||page.index>8||!page.input||typeof page.input!=='object')
   ||new Set(request.pages.map(p=>p.index)).size!==request.pages.length||JSON.stringify(request).length>300000)throw new Error('生成任务参数无效');
  if(request.replaceAll!==undefined && (request.replaceAll!==true || !request.baseJobId || request.kind!=='image' || request.sampleIndex!==undefined))throw new Error('整组重做参数无效');
  if(request.sampleIndex!==undefined && (!['image','video'].includes(request.kind)||request.baseJobId||!Number.isInteger(request.sampleIndex)||!request.pages.some(p=>p.index===request.sampleIndex)))throw new Error('试样页参数无效');
  if (request.kind === 'image') for (const page of request.pages) {
   if (request.sampleIndex !== undefined && page.index !== request.sampleIndex) continue;
   const issue = imageInputIssue(page.input);
   if (issue) throw new Error(`第 ${page.index + 1} 张：${issue}`);
  }
  const fingerprint=createHash('sha256').update(JSON.stringify({...request,pages:request.pages.map(page=>{const {referenceSnapshot:_,...input}=page.input;return {...page,input};})})).digest('hex');
  const base=request.baseJobId?this.owned(profileId,request.baseJobId):undefined;
  if(base && (base.taskId!==request.taskId || base.variantId!==request.variantId || base.kind!==request.kind || base.scope!==undefined && base.scope!==request.scope || !request.replaceAll && request.pages.some(p=>!base.pages.some(old=>old.index===p.index))))throw new Error('重做来源与当前任务、方案或画面不一致');
  if(base?.pages.some(p=>p.state==='running') || base && ['running','queued'].includes(base.state))throw new Error('请等待当前批次完成，或暂停后等待当前项完成');
  const existing=this.jobs.find(job=>job.id!==base?.id&&job.profileId===profileId&&job.taskId===request.taskId&&job.variantId===request.variantId&&(['queued','running','paused','interrupted'].includes(job.state)||job.pages.some(p=>p.state==='running')));
  if(existing) { if(existing.fingerprint===fingerprint)return structuredClone(existing); throw new Error('当前方案已有生成批次，请继续、重做或结束该方案的批次'); }
  const pages:MediaPage[]=base && !request.replaceAll ? base.pages.map(old=>{
   const replacement=request.pages.find(p=>p.index===old.index);
   if(replacement) {
    const input = base.sampleIndex !== undefined && !base.sampleApproved && old.index !== base.sampleIndex
      ? { ...structuredClone(old.input), ...structuredClone(replacement.input) }
      : structuredClone(replacement.input);
    if(base.state==='paused' && base.sampleIndex===undefined && old.input.referenceSnapshot && !input.referenceSnapshot)input.referenceSnapshot=old.input.referenceSnapshot;
    return {index:replacement.index,input,state:'queued'};
   }
   if(old.state==='succeeded')return structuredClone(old);
   return {...structuredClone(old),excluded:true,state:'failed',result:{ok:false,error:'本轮未选择生成，可选中此页后重做。'}};
  }) : request.pages.map(p=>({...structuredClone(p),state:'queued'}));
  const job:MediaJob={id:randomUUID(),profileId,...structuredClone(request),billingRoundId:request.kind==='video'?randomUUID():request.billingRoundId??base?.billingRoundId??base?.id,fingerprint,state:'queued',pages,createdAt:Date.now(),updatedAt:Date.now()};
  if(base && ['paused','interrupted'].includes(base.state)){base.state='cancelled';base.message='已创建重做版本，原描述与已有成果保留。';base.updatedAt=Date.now();}
  this.jobs.push(job); this.save(); this.schedule(); return structuredClone(job);
 }
 cancel(profileId:string,id:string) { const job=this.owned(profileId,id);job.state='cancelled';job.message='已结束后续生成，已完成素材仍保留。';job.updatedAt=Date.now();this.save();return structuredClone(job); }
 private owned(profileId:string,id:string) { const job=this.jobs.find(j=>j.id===id&&j.profileId===profileId); if(!job)throw new Error('生成任务不属于当前工作空间');return job; }
 pause(profileId:string,id:string) {
  const job=this.owned(profileId,id);
  if(['queued','running'].includes(job.state)){job.state='paused';job.message='已暂停后续生成，正在处理的这一项会先完成。';job.updatedAt=Date.now();this.save();}
  return structuredClone(job);
 }
 resume(profileId:string,id:string) {
  const job=this.owned(profileId,id);
  if(this.recoveryError)throw new Error(this.recoveryError);
  if(profileId!==this.deps.profile())throw new Error('请返回原工作空间继续');
  if(job.state==='cancelled')throw new Error('本批次已结束，请新建生成批次');
  if(job.pages.some(p=>p.state==='running'))throw new Error('当前项仍在处理，请等它完成');
  if(this.jobs.some(j=>j.id!==id&&j.profileId===profileId&&j.taskId===job.taskId&&j.variantId===job.variantId&&(['queued','running','paused'].includes(j.state)||j.pages.some(p=>p.state==='running'))))throw new Error('当前方案已有其他生成批次');
  const sampleSucceeded = job.sampleIndex !== undefined && job.pages.find(p=>p.index===job.sampleIndex)?.state==='succeeded';
  if (job.kind === 'image') for (const page of job.pages) {
   if (page.excluded || page.state === 'succeeded' || job.sampleIndex !== undefined && !job.sampleApproved && !sampleSucceeded && page.index !== job.sampleIndex) continue;
   const issue = imageInputIssue(page.input);
   if (issue) throw new Error(`第 ${page.index + 1} 张：${issue}，请补齐后继续`);
  }
  if(sampleSucceeded)job.sampleApproved=true;
  for(const page of job.pages)if(!page.excluded && page.state!=='succeeded'){page.state='queued';delete page.result;}
  if(job.pages.every(p=>p.excluded || p.state==='succeeded')){job.state='succeeded';job.message=undefined;job.updatedAt=Date.now();this.save();return structuredClone(job);}
  job.state='queued';job.message=undefined;job.updatedAt=Date.now();this.save();this.schedule();return structuredClone(job);
 }
 /** Recover the write-to-assets / write-to-job crash window without generating again. */
 reconcile(profileId:string,assets:{id:string;filePath?:string;type:string;taskId?:string;tags?:string[];deletedAt?:number|null}[]) {
  let changed=false;
  for(const job of this.jobs.filter(j=>j.profileId===profileId&&j.state!=='running'))for(const page of job.pages.filter(p=>p.state==='interrupted')) {
   const found=assets.find(a=>!a.deletedAt&&a.taskId===job.taskId&&a.filePath&&a.tags?.includes(`media-job:${job.id}`)&&a.tags.includes(`media-page:${page.index}`));
   if(found){page.state='succeeded';page.result={ok:true,assetId:found.id,filePath:found.filePath,mimeType:found.type==='video'?'video/mp4':'image/png',placeholder:found.tags?.includes('placeholder')};changed=true;}
  }
  for(const job of this.jobs)if(job.state==='interrupted'&&job.pages.every(p=>p.excluded || p.state==='succeeded')){job.state='succeeded';changed=true;}
  if(changed)this.save();
 }
 private schedule() {
  void this.pump().catch(error=>{
   console.error('Media queue stopped',error);
   this.recoveryError='生成记录保存失败，请保留当前素材并检查磁盘后重启；尚未自动重试。';
   this.deps.changed();
  });
 }
 private async pump() {
  if(this.processing)return;
  this.processing=true;
  try {
   let job:MediaJob|undefined;
   while((job=this.jobs.find(j=>j.profileId===this.deps.profile()&&j.state==='queued'))) {
    job.state='running';job.updatedAt=Date.now();this.save();
    const executionPages=job.sampleIndex!==undefined&&!job.sampleApproved ? [...job.pages].sort((a,b)=>Number(b.index===job!.sampleIndex)-Number(a.index===job!.sampleIndex)) : job.pages;
    for(const page of executionPages) {
     if(job.state!=='running')break;
     if(job.profileId!==this.deps.profile()){job.state='paused';job.message='请返回原工作空间继续生成';break;}
     if(page.excluded || page.state!=='queued')continue;
     page.state='running';page.stage='准备生成请求';page.stageAt=Date.now();job.updatedAt=Date.now();this.save();
     let result:MediaResult;
     try { result=await this.deps.execute(structuredClone(job),structuredClone(page)); }
     catch(error){result={ok:false,error:error instanceof Error?error.message:'生成失败'};}
     page.result=result;page.state=result.ok&&result.filePath?'succeeded':'failed';job.updatedAt=Date.now();
     if(job.sampleIndex===page.index && !job.sampleApproved && job.state==='running'){job.state='paused';job.message=page.state==='succeeded'?(job.kind==='video'?'试片已保存，看过并认可后再继续其余镜头。':'试样已保存，请查看后继续剩余图片。'):[job.kind==='video'?'试片未完成；其余镜头尚未生成。':'试样未完成，请调整或重试试样；其余图片尚未生成。',result.error].filter(Boolean).join(' ');}
     if(!result.ok&&!result.qualityRejected&&job.state==='running'){job.state='paused';job.message=result.error??'生成失败，请检查后继续';}
     this.save();
    }
    if(job.state==='running')job.state=job.pages.every(p=>p.excluded || p.state==='succeeded')?'succeeded':job.pages.some(p=>p.state==='succeeded')?'partial':'failed';
    job.updatedAt=Date.now();this.save();
   }
  } finally {this.processing=false;}
 }
}
