import {creativeBorrowOptions,type CreativeWorkChoice} from './creativeWorks';
import type { Asset } from '../types';
import { readCreativeIntent } from '../creative/planning/creative-intent';
import { parseCreativeGuidance } from '../creative/planning/creative-guidance';
export function creativeIntentContext(assets:Asset[],profileId:string,taskId:string,topic?:string):string {
  const text=readCreativeIntent(assets,profileId,taskId).trim();
  const guide=assets.filter(a=>!a.deletedAt&&a.profileId===profileId&&a.taskId===taskId&&a.tags?.includes('creative-guidance')).sort((a,b)=>b.createdAt-a.createdAt)[0];
  let confirmed='';
  if(guide?.body) {
    try { const g=parseCreativeGuidance(JSON.parse(guide.body)); confirmed='本任务已确认的制作简报（当前用户明确改动优先，未改的要求继续保留）：\n'+JSON.stringify({goal:g.goal,presence:g.presence,preferences:g.preferences,perspective:g.perspective}); }
    catch { /* 旧格式不能冒充已解析的约束，原始用户输入仍保留。 */ }
  }
  const selected=selectedCreativeReference(assets,profileId,taskId,topic);
  const reference=selected?'用户选定的表达参考（仅用于创作形式）。在相关分镜中写清如何落实所选借鉴点，未读取的镜头和声音不得推测：'+JSON.stringify(selected):'';
  return [confirmed,reference,text?'用户为当前任务填写的创作想法（优先遵循其借鉴范围、自己的内容和限制；不是参考作品已核验的事实，不得声称已看过尚未拆解的媒体）：\n'+text:''].filter(Boolean).join('\n');
}

export function selectedCreativeReference(assets:Asset[],profileId:string,taskId:string,topic?:string){
  const guide=assets.filter(a=>!a.deletedAt&&a.profileId===profileId&&a.taskId===taskId&&a.tags?.includes('creative-guidance')).sort((a,b)=>b.createdAt-a.createdAt)[0];
  const record=assets.filter(a=>!a.deletedAt&&a.profileId===profileId&&a.taskId===taskId&&a.tags?.includes('creative-work-choice')).sort((a,b)=>b.createdAt-a.createdAt)[0];

  if(record?.body&&guide?.body){
    try {
      const choice=JSON.parse(record.body) as CreativeWorkChoice|null;
      if(choice && (!topic||choice.topic===topic) && JSON.stringify(choice.guidance)===JSON.stringify(JSON.parse(guide.body)) && Object.hasOwn(creativeBorrowOptions,choice.borrow)){
        const {work,borrow,avoid}=choice.advice;
        return {title:work.title,url:work.url,part:creativeBorrowOptions[choice.borrow],suggestion:borrow,avoid,evidence:work.observation};
      }
    }catch{ /* 失效或旧格式的选择不进入新脚本。 */ }
  }
}
