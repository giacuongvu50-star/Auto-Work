import { retainJobs } from '../../jobRetention';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ImageCardCopy } from '@gravity/core';
export interface PromptInput {completedPrompts?:{title:string;prompt:string;card?:ImageCardCopy}[];taskId:string;variantId?:string;kind:'image'|'video';imageStyle?:string;imageModelId?:string;imageAspectRatio?:import('@gravity/core').ImageAspectRatio;imageReferenceId?:string;imageCount?:number;imagePurpose?:'cover'|'illustration';imageConcept?:string;imageContext?:string;imageQuality?:import("@gravity/core").ImageQuality;imageBrief?:{label:string;sourceText:string};videoDurationSec?:number;videoModelId?:string}
export interface PromptOutput {ok:boolean;prompt?:string;card?:ImageCardCopy;prompts?:{title:string;prompt:string;card?:ImageCardCopy}[];error?:string;notice?:string;usedTemplate?:boolean}
export interface PromptPage {index:number;input:PromptInput;before:string;state:'queued'|'running'|'succeeded'|'failed';output?:PromptOutput}
export interface PromptRequest {taskId:string;variantId:string;scope:string;kind:'image'|'video';count:number;mode:'pages'|'plan';pages:Pick<PromptPage,'index'|'input'|'before'>[]}
export interface PromptJob extends Omit<PromptRequest,'pages'> {id:string;profileId:string;pages:PromptPage[];state:'queued'|'running'|'succeeded'|'partial'|'interrupted'|'cancelled';createdAt:number;updatedAt:number}
export class PromptQueue {
 private jobs:PromptJob[]=[];private running=false;private error='';
 constructor(private deps:{file:string;profile:()=>string|null;execute:(input:PromptInput)=>Promise<PromptOutput>;changed:()=>void}) {
  if(existsSync(deps.file))try{const data=JSON.parse(readFileSync(deps.file,'utf8'));if(!Array.isArray(data)||data.some(j=>!j.id||!j.profileId||!Array.isArray(j.pages)))throw Error('记录损坏');this.jobs=data;for(const job of this.jobs)if(['running','queued'].includes(job.state)||job.pages.some(p=>p.state==='running')){if(job.state!=='cancelled')job.state='interrupted';for(const page of job.pages)if(page.state==='running')page.state='failed';}this.save();}catch{this.error='优化记录无法读取，请保留记录文件并联系支持。';}
 }
 private save(){this.jobs=retainJobs(this.jobs).kept;mkdirSync(dirname(this.deps.file),{recursive:true});writeFileSync(this.deps.file+'.tmp',JSON.stringify(this.jobs),{mode:0o600});renameSync(this.deps.file+'.tmp',this.deps.file);this.deps.changed();}
 interrupt(){for(const job of this.jobs)if(['queued','running'].includes(job.state)){job.state='interrupted';job.updatedAt=Date.now();}this.save();}
 list(profile:string){if(this.error)throw Error(this.error);return structuredClone(this.jobs.filter(j=>j.profileId===profile));}
 hasRunning(){return this.jobs.some(j=>j.pages.some(p=>p.state==='running'));}
 private owned(profile:string,id:string){const j=this.jobs.find(j=>j.id===id&&j.profileId===profile);if(!j)throw Error('优化任务不属于当前工作空间');return j;}
 start(profile:string,request:PromptRequest){
  if(this.error)throw Error(this.error);
  if(profile!==this.deps.profile())throw Error('工作空间已切换');
  if(!request.taskId||!request.variantId||typeof request.scope!=='string'||request.scope.length>2000||!['image','video'].includes(request.kind)||!['pages','plan'].includes(request.mode)||!Number.isInteger(request.count)||request.count<1||request.count>9||!Array.isArray(request.pages)||request.pages.length<1||request.pages.length>9||new Set(request.pages.map(p=>p.index)).size!==request.pages.length||request.pages.some(p=>!Number.isInteger(p.index)||p.index<0||p.index>=request.count||typeof p.before!=='string'||p.input?.taskId!==request.taskId||p.input.kind!==request.kind||p.input.variantId!==request.variantId)||JSON.stringify(request).length>300000)throw Error('优化参数无效');
  if(this.jobs.some(j=>j.profileId===profile&&j.taskId===request.taskId&&['queued','running'].includes(j.state)))throw Error('此任务已有后台优化，请等待完成');
  const job:PromptJob={...structuredClone(request),id:randomUUID(),profileId:profile,pages:request.pages.map(p=>({...structuredClone(p),state:'queued'})),state:'queued',createdAt:Date.now(),updatedAt:Date.now()};
  this.jobs.push(job);this.save();this.schedule();return structuredClone(job);
 }
 resume(profile:string,id:string,resolvedVariantId?:string){const job=this.owned(profile,id);if(this.error)throw Error(this.error);if(profile!==this.deps.profile()||this.hasRunning())throw Error('请等待当前优化完成并返回原工作空间');if(job.state==='cancelled')throw Error('已结束的批次不能继续');if(resolvedVariantId&&resolvedVariantId!==job.variantId){if(job.variantId!=='default')throw Error('内容方案已变更');job.variantId=resolvedVariantId;for(const page of job.pages)page.input.variantId=resolvedVariantId;}for(const p of job.pages)if(p.state!=='succeeded'){if(job.mode==='plan' && p.output?.prompts?.length)p.input.completedPrompts=structuredClone(p.output.prompts);p.state='queued';delete p.output;}job.state='queued';job.updatedAt=Date.now();this.save();this.schedule();}
 cancel(profile:string,id:string){const j=this.owned(profile,id);j.state='cancelled';j.updatedAt=Date.now();this.save();}
 private schedule(){void this.pump().catch(()=>{this.error='优化记录保存失败，请检查磁盘后重新打开应用；未自动重试。';this.deps.changed();});}
 private async pump(){if(this.running)return;this.running=true;try{
  let job:PromptJob|undefined;
  while((job=this.jobs.find(j=>j.state==='queued'&&j.profileId===this.deps.profile()))){const current=job;current.state='running';this.save();let cursor=0;
   const worker=async()=>{while(cursor<current.pages.length&&current.state==='running'){
    if(current.profileId!==this.deps.profile()){current.state='interrupted';break;}
    const page=current.pages[cursor++];if(page.state!=='queued')continue;page.state='running';current.updatedAt=Date.now();this.save();
    try{page.output=await this.deps.execute(structuredClone(page.input));if(!page.output.ok||!page.output.prompt?.trim())throw Error(page.output.error||'优化结果为空');if(current.mode==='plan'&&current.count>1&&(page.output.prompts?.length!==current.count||page.output.prompts.some(p=>!p.prompt.trim())))throw Error('整组描述不完整，原描述已保留');page.state='succeeded';}catch(e){page.state='failed';page.output={...page.output,ok:false,error:e instanceof Error?e.message:'优化失败'};}
    current.updatedAt=Date.now();this.save();
   }};
   await Promise.all([worker(),worker()]);if(current.state==='running')current.state=current.pages.every(p=>p.state==='succeeded')?'succeeded':'partial';current.updatedAt=Date.now();this.save();
  }
 }finally{this.running=false;}}
}
