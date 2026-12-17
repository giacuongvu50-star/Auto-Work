import { parseContentHandoff, normalizeVariants, genId, type ContentVariant } from '@gravity/core';
import { getActiveProfile, getActivePlanBundle, getLatestStrategy, listSessions, listMessages, listContents, getContent, savePlan, addPlanTask, saveContent, updateContent, setTaskStatus } from '../repo';
import { chatMemoryContext } from '../chat/memory/chatMemory';
import { draftTaskError } from './draftTaskGuard';
import { emitToRenderer } from '../events';

let pending:Promise<unknown>|null=null;
/** 串行处理双击；重启后通过固定方案 id 和实际内容恢复，不依赖 UI 已读标志。 */
export async function acceptContentHandoff(sessionId:string,messageId:string) {
 if(pending)throw new Error('正在带入作品，请稍候再试');
 const work=accept(sessionId,messageId);pending=work;
 try{return await work;}finally{if(pending===work)pending=null;}
}
async function accept(sessionId:string,messageId:string) {
 if(typeof sessionId!=='string'||typeof messageId!=='string'||sessionId.length>200||messageId.length>200)throw new Error('行动卡标识无效');
 const context=chatMemoryContext();
 const check=()=>{if(context!==chatMemoryContext())throw new Error('工作空间或账号已切换，请重新打开行动卡');};
 const profile=await getActiveProfile();check();
 if(!profile||!(await listSessions()).some(s=>s.id===sessionId))throw new Error('此行动卡不属于当前工作空间');check();
 const message=(await listMessages(sessionId)).find(m=>m.id===messageId&&m.role==='tool'&&m.toolName==='prepare_content_handoff');check();
 const handoff=message&&parseContentHandoff(message.content);
 if(!handoff||handoff.profileId!==profile.id)throw new Error('行动卡已失效，请回到对话重新整理');
 const draft=handoff.draft, variantId=`guided_${messageId}`;
 const bundle=await getActivePlanBundle();check();
 const contents=await listContents();check();
 const accepted=contents.find(content=>content.variants.some(v=>v.id===variantId));
 if(accepted){
  const task=bundle?.tasks.find(t=>t.id===accepted.taskId);
  if(!task)throw new Error('原任务已移出当前计划，请在内容库查看，未重复创建');
  if(task.contentId!==accepted.id){
   if(task.contentId)throw new Error('任务已采用其他内容，请在编辑器核对，未覆盖');
   const blocked=await draftTaskError(task);check();if(blocked)throw new Error(blocked);
   await setTaskStatus(task.id,'review',accepted.id);check();
  }
  emitToRenderer('plan:event',{type:'changed'});
  return {taskId:task.id,variantId,profileId:profile.id,reused:true};
 }
 let task=bundle?.tasks.find(t=>t.date===draft.date&&t.channel===draft.channel&&t.format===draft.format&&t.topic===draft.topic&&t.status!=='skipped');
 if(!task){
  if(!bundle){
   const strategy=await getLatestStrategy(profile.id);check();
   if(!strategy)return {blocked:'strategy-missing' as const,profileId:profile.id};
   if(!strategy.confirmedAt)return {blocked:'strategy-confirmation' as const,profileId:profile.id};
   const plan={id:genId('plan'),profileId:profile.id,strategyId:strategy.id,startDate:draft.date,days:1,createdAt:Date.now(),rationale:'从对话开始的单篇创作'};
   task={id:genId('task'),planId:plan.id,profileId:profile.id,date:draft.date,channel:draft.channel,format:draft.format,topic:draft.topic,goal:draft.goal,status:'todo'};
   check();await savePlan(plan,[task]);check();
  }else{
   task=await addPlanTask({date:draft.date,channel:draft.channel,format:draft.format,topic:draft.topic,goal:draft.goal},{planId:bundle.plan.id,profileId:profile.id});check();
  }
 }
 const blocked=await draftTaskError(task);check();if(blocked)throw new Error(blocked);
 const variant:ContentVariant={id:variantId,title:draft.title,body:draft.body,hashtags:draft.hashtags,coverIdea:draft.coverIdea,mediaKind:draft.mediaKind,mediaPlan:draft.mediaPlan,notes:'来自对话行动卡，请核对后继续制作'};
 const contentId=task.contentId??`guided_content_${messageId}`;
 const existing=await getContent(contentId);check();
 if(task.contentId&&!existing)throw new Error('原任务内容暂时无法读取，请稍后重试');
 if(existing){
  if(existing.taskId!==task.id||(existing.profileId&&existing.profileId!==profile.id))throw new Error('内容归属不匹配');
  if(!existing.variants.some(v=>v.id===variantId)){
   const normalized=normalizeVariants([...existing.variants,variant]);
   if(!normalized.ok)throw new Error(normalized.reason);
   await setTaskStatus(task.id,'review',contentId);check();
   await updateContent(contentId,{variants:[...existing.variants,variant],expectedRevision:existing.revision});check();
  }
 }else{
  await saveContent({id:contentId,taskId:task.id,profileId:profile.id,channel:draft.channel,format:draft.format,variants:[variant],usedAssetIds:[],createdAt:Date.now()});check();
 }
 await setTaskStatus(task.id,'review',contentId);check();
 emitToRenderer('plan:event',{type:'changed'});
 return {taskId:task.id,variantId,profileId:profile.id,reused:false};
}
