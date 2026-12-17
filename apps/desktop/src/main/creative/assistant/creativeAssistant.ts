import {getMiniMaxAccess as getMiniMaxKey} from '../../media/providers/minimaxAccess';
import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import { readMaterialSelection, selectableMaterial } from '../materials/creativeMaterialSelection';
import { readCreativeWorkChoice } from '../drafts/creativeWorks';
import { readCreativeHotEvidence } from '../../research/topics/creativeHotlists';
import { setGuideCreativeReader } from '../../workspace/guidance/workbenchGuide';
import { app } from 'electron';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseCreativeGuidance, creativeWorkspace, recommendCreativeInputs, type CreativeKind, type Asset, type CreativeRecommendation, type CreativeHotEvidence, type CreativeWorkChoice } from '@gravity/core';
import { MediaQueue, type MediaJob, type MediaPage } from '../../media/usage/mediaQueue';
import { secureHandle } from '../../ipcSecurity';
import { getActiveProfile, getActiveProfileId, getPlanTask, listAssets } from '../../repo';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';

import { trackGeneration } from '../../media/usage/generationActivity';
import { onSessionInvalidated, assertSessionWork } from '../../sessionWork';
import { emitToRenderer } from '../../events';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { taskImageBrief, readCreativeGuidance, analyzeCreative, fetchReferenceCreative, renderCreative, type CreativeDraft } from '../../media/reference/referenceCreative';

export function registerCreativeAssistantIpc() {
 const queue=new MediaQueue({file:join(app.getPath('userData'),'creative-jobs.json'),profile:getActiveProfileId,changed:()=>emitToRenderer('creative:changed',{}),execute:trackGeneration(execute)});
 setGuideCreativeReader(profile=>queue.list(profile));
 onSessionInvalidated(()=>queue.interrupt());
 async function validate(taskId:string,kind:CreativeKind){
  if(typeof taskId!=='string'||!['image','video'].includes(kind))throw Error('请选择创作任务');
  const profile=getActiveProfileId(),task=await getPlanTask(taskId);
  if(!profile||!task||(kind==='video')!==(task.format==='video_script'))throw Error('请选择当前工作空间内对应的任务');
  const error=await draftTaskError(task);if(error)throw Error(error);
  assertSessionWork();if(profile!==getActiveProfileId())throw Error('工作空间已切换');return {profile,task};
 }
 async function execute(job:MediaJob,page:MediaPage){
  const kind=page.input.kind as CreativeKind,{profile,task}=await validate(job.taskId,kind);
  const check=()=>{assertSessionWork();if(profile!==job.profileId||profile!==getActiveProfileId())throw Error('工作空间已切换，请返回原任务继续');};check();
  const progress=(message:string)=>{check();queue.progress(profile,job.id,message);};
  if(page.input.action==='render'){
   progress('正在制作并检查画面，离开此页也会继续');
   const output=await renderCreative(job.taskId,kind,String(page.input.draftId));check();
   return {ok:true,assetId:output.id,filePath:output.filePath};
  }
  const assets=await listAssets();check();
  const guidance=page.input.guidance?parseCreativeGuidance(page.input.guidance):readCreativeGuidance(assets,job.taskId,kind);
  if(guidance&&guidance.platform!==task.channel)throw Error('任务平台已改变，请调整并重新确认创作方向');
  const hotEvidence=Object.hasOwn(page.input,'hotEvidence')?(page.input.hotEvidence as CreativeHotEvidence|null)??undefined:readCreativeHotEvidence(assets,job.taskId,kind);
  if(!Object.hasOwn(page.input,'hotEvidence'))queue.checkpoint(profile,job.id,page.index,{hotEvidence:hotEvidence??null});
  if(hotEvidence&&hotEvidence.snapshot.expiresAt<=Date.now())throw Error('榜单依据已过期，请刷新并新建方案');
  if(hotEvidence&&hotEvidence.snapshot.platform!==task.channel)throw Error('榜单平台已改变，请重新选择');
  const workChoice=page.input.workChoice as CreativeWorkChoice|undefined;
  const original=page.input.mode==='original';
  if(workChoice&&(JSON.stringify(workChoice.guidance)!==JSON.stringify(guidance)||workChoice.topic!==task.topic))throw Error('推荐条件已改变，请重新选择作品');
  // 成功写回服务端但本地队列尚未提交时，恢复已有制作单，不再调用模型。
  const saved=assets.filter(a=>a.taskId===job.taskId&&a.tags?.includes('creative-draft')&&a.createdAt>=job.createdAt).sort((a,b)=>b.createdAt-a.createdAt).find(a=>{try{return JSON.parse(a.body!).kind===kind;}catch{return false;}});
  if(saved){const d=JSON.parse(saved.body!) as CreativeDraft;return draftResult(d,profile);}
  const usable=async(a:Asset)=>{try{await checkedAssetPath(join(app.getPath('userData'),'assets',profile),a.filePath);return true;}catch{return false;}};
  const selectedMaterialIds=readMaterialSelection(assets,job.taskId,kind)??assets.filter(a=>a.taskId===job.taskId&&selectableMaterial(a)).map(a=>a.id).slice(0,CREATIVE_MATERIAL_POOL_LIMIT);
  const own:Asset[]=[],refs:Asset[]=[];
  for(const a of assets.filter(a=>a.filePath&&!a.tags?.includes('placeholder')&&!a.tags?.includes('creative-output')).sort((a,b)=>Number(b.taskId===job.taskId)-Number(a.taskId===job.taskId)||b.createdAt-a.createdAt)){
   if(own.length>=CREATIVE_MATERIAL_POOL_LIMIT&&refs.length>=12)break;
   if(a.source==='reference'&&a.type===kind&&refs.length<12&&await usable(a))refs.push(a);
   else if(selectedMaterialIds.includes(a.id)&&a.source!=='reference'&&['image','screenshot','video'].includes(a.type)&&own.length<CREATIVE_MATERIAL_POOL_LIMIT&&await usable(a))own.push(a);
  }
  own.sort((a,b)=>selectedMaterialIds.indexOf(a.id)-selectedMaterialIds.indexOf(b.id));
  if(selectedMaterialIds?.some(id=>!own.some(a=>a.id===id)))throw Error('关联素材已不可用，请从素材库重新选择后准备方案');
  if(!own.length)throw Error('还缺自己的素材。请点击“从素材库选择”关联照片、截图或视频，再继续；已找到的参考会保留。');
  if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
  const key=getMiniMaxKey();if(!key)throw Error('请登录后使用搜索和图片理解服务');
  const evidence=(a:Asset,role:string)=>{
   const fingerprint=createHash('sha256').update(readFileSync(a.filePath!)).digest('hex');
   return assets.find(v=>v.tags?.includes('vision-v1:'+a.id+':'+fingerprint+':'+role))?.body?.slice(0,2800);
  };
  progress(original?'正在根据任务筛选自己的素材':'正在按任务推荐参考和自有素材');
  const candidatesKey=(hotEvidence?hotEvidence.snapshot.id+':'+hotEvidence.item.id:'none')+'|'+refs.map(a=>a.id).sort().join(',')+'|'+own.map(a=>a.id).sort().join(',');
  const workspaceProfile=guidance?.purpose==='product'?await getActiveProfile():undefined;check();
  if(guidance?.purpose==='product'&&(!workspaceProfile||workspaceProfile.id!==profile))throw Error('工作空间已切换，请重新准备方案');
  const workspace=creativeWorkspace(workspaceProfile);
  const imageBrief=kind==='image'?await taskImageBrief(task):undefined;check();
  const selection=(page.input.candidatesKey===candidatesKey?page.input.selection as CreativeRecommendation|undefined:undefined)??await recommendCreativeInputs(currentProvider(),{imageBrief,workspace,mode:original?'original':'reference',workChoice,hotEvidence,guidance,topic:task.topic,kind,references:original?[]:refs.map(a=>({id:a.id,title:a.title,evidence:evidence(a,'reference')})),materials:own.map(a=>({id:a.id,title:a.title,evidence:evidence(a,'own')}))});check();
  if(selection.materialIds.some(id=>!own.some(a=>a.id===id)))throw Error('已选择的素材不可用，请调整素材后新建方案');
  selection.materialIds.sort((a,b)=>selectedMaterialIds.indexOf(a)-selectedMaterialIds.indexOf(b));
  queue.checkpoint(profile,job.id,page.index,{selection,candidatesKey});
  let referenceId=original?undefined:(page.input.referenceId as string|undefined)??workChoice?.advice.work.referenceId??selection.referenceId;
  if(workChoice&&!page.input.referenceId){
   const work=workChoice.advice.work;
   if(work.referenceId){if(!refs.some(a=>a.id===work.referenceId))throw Error('已选择的参考文件不可用，请重新导入并选择');referenceId=work.referenceId;}
   else if(work.url){progress('正在读取你选择的具体作品');referenceId=await fetchReferenceCreative(job.taskId,kind,work.url,work.title);check();}
   else throw Error('已选择的作品缺少原文件或链接');
  }
  if(!original&&!workChoice&&hotEvidence&&hotEvidence.item.kind===kind&&!page.input.referenceId){
   progress('正在读取用户选中的真实榜单作品');
   referenceId=await fetchReferenceCreative(job.taskId,kind,hotEvidence.item.url,hotEvidence.item.title);check();
  }
  if(!original&&!referenceId){
   throw Error('请指定参考作品链接或导入原文件，也可以选择原创制作。');
  }
  queue.checkpoint(profile,job.id,page.index,{referenceId:referenceId??null});
  progress(original?'正在分析自己的素材并安排方案，已分析素材会复用':'正在拆解真实画面并安排镜头，已分析素材会复用');
  const draft=await analyzeCreative(job.taskId,kind,referenceId??undefined,selection.materialIds,guidance,workChoice?.advice.fit??selection.reason,hotEvidence??null,workChoice,progress);check();
  return draftResult(draft,profile);
 }
 function draftResult(draft:CreativeDraft,profile:string){const dir=join(app.getPath('userData'),'assets',profile,draft.id);mkdirSync(dir,{recursive:true});const filePath=join(dir,'draft.json');writeFileSync(filePath,JSON.stringify(draft),{mode:0o600});return {ok:true,assetId:draft.id,filePath};}
 secureHandle('creative:allJobs',()=>{assertSessionWork();const profile=getActiveProfileId();return profile?queue.list(profile):[];});
 secureHandle('creative:jobs',async(_e,taskId:string,kind:CreativeKind)=>{const {profile}=await validate(taskId,kind);return queue.list(profile).filter(j=>j.taskId===taskId&&j.pages[0]?.input.kind===kind);});
 secureHandle('creative:start',async(_e,taskId:string,kind:CreativeKind,action:'prepare'|'render',draftId?:string)=>{
  const {profile}=await validate(taskId,kind);
  if(!['prepare','render'].includes(action)||action==='render'&&(typeof draftId!=='string'||!/^brief_[\w-]+$/.test(draftId)))throw Error('请选择有效的制作方案');
  const active=queue.list(profile).find(j=>j.taskId===taskId&&['queued','running'].includes(j.state));if(active)return active;
  if(action==='prepare')for(const job of queue.list(profile).filter(j=>j.taskId===taskId&&['paused','interrupted'].includes(j.state)))queue.cancel(profile,job.id);
  const assets=action==='prepare'?await listAssets():[];
  const guidance=action==='prepare'?readCreativeGuidance(assets,taskId,kind):undefined;
  const hotEvidence=action==='prepare'?readCreativeHotEvidence(assets,taskId,kind):undefined;
  const workChoice=action==='prepare'?readCreativeWorkChoice(assets,taskId,kind,guidance,(await getPlanTask(taskId))?.topic):undefined;
  assertSessionWork();if(profile!==getActiveProfileId())throw Error('工作空间已切换');
  return queue.start(profile,{taskId,kind:'explain',variantId:action==='prepare'?'creative-prepare-'+kind:draftId!,scope:'creative-assistant',pages:[{index:0,input:{action,kind,mode:workChoice?'reference':'original',...(workChoice?{workChoice}:{}),hotEvidence:hotEvidence??null,...(guidance?{guidance}:{}),...(draftId?{draftId}:{})}}]});
 });
 secureHandle('creative:resume',async(_e,taskId:string,kind:CreativeKind,id:string)=>{const {profile}=await validate(taskId,kind);const job=queue.list(profile).find(j=>j.id===id&&j.taskId===taskId&&j.pages[0]?.input.kind===kind);if(!job)throw Error('任务不属于当前创作');return queue.resume(profile,id);});
}
