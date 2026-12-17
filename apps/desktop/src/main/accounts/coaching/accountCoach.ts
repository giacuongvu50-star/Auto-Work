import {minimaxFetch} from '../../media/providers/minimaxTransport';
import {getMiniMaxAccess as getMiniMaxKey} from '../../media/providers/minimaxAccess';
import { createHash } from 'node:crypto';
import { accountCoachPrompt, accountKnowledge, retrieveAccountKnowledge, parseAccountCoachInput, parseAccountCoachOutput, completeStructured, fetchCreativeHotlist, searchCreativeReferences, genId,
  type AccountCoachResult, type AccountCoachSource, type AccountCoachState, type AccountJourney } from '@gravity/core';
import { getActiveProfile, listAssets, addAsset, listPublishOverview } from '../../repo';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import { assertSessionWork } from '../../sessionWork';
import { hasRealProvider, currentProvider, NO_PROVIDER_MSG } from '../../llmProvider';


const locks=new Set<string>();
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,40);
const safeUrl=(value:unknown)=>{try{const u=new URL(String(value));return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:undefined;}catch{return undefined;}};
async function context(profileId:string){
  if(typeof profileId!=='string'||!/^[\w-]{1,100}$/.test(profileId))throw Error('请选择当前起号空间');
  const started=chatMemoryContext();const check=()=>{assertSessionWork();if(started!==chatMemoryContext())throw Error('工作空间已变化，请返回原空间查看，未继续写入');};
  const profile=await getActiveProfile();check();if(!profile||profile.id!==profileId||profile.kind!=='personal')throw Error('请在个人起号空间使用这个引导');return {profile,check};
}
export async function readAccountCoach(profileId:string):Promise<AccountCoachState>{
  const c=await context(profileId),assets=(await listAssets()).filter(a=>a.profileId===profileId&&!a.deletedAt);c.check();
  const results=assets.filter(a=>a.tags.includes('account-coach-result')).sort((a,b)=>b.createdAt-a.createdAt).slice(0,30).flatMap(a=>{try{const v=JSON.parse(a.body??'');return v.profileId===profileId&&['topics','needs','outreach'].includes(v.action)&&Array.isArray(v.sources)?[v as AccountCoachResult]:[];}catch{return [];}});
  let startedAt=Infinity;const completed=new Set<number>();
  for(const a of assets.filter(a=>a.tags.includes('account-journey')))try{
    const v=JSON.parse(a.body??'');if(Number.isFinite(v.startedAt)&&Array.isArray(v.completed)){
      startedAt=Math.min(startedAt,v.startedAt);
      for(const n of v.completed)if(typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<7)completed.add(n);
    }
  }catch{}
  const journey:AccountJourney|null=Number.isFinite(startedAt)?{startedAt,completed:[...completed].sort()}:null;
  return {results,knowledge:accountKnowledge(assets,profileId),journey};
}
export async function runAccountCoach(raw:unknown, collected?:AccountCoachSource[], guard?:()=>void):Promise<AccountCoachResult>{
  const input=parseAccountCoachInput(raw),c=await context(input.profileId),key=input.profileId;
  if(locks.has(key))throw Error('正在整理这一步，请等待结果后继续');locks.add(key);
  try{
    const state=await readAccountCoach(input.profileId);c.check();
    const {refresh:_,...conditions}=input;
    const inputKey=digest(collected?[conditions,collected.map(({id,text,url})=>({id,text,url}))]:conditions),now=Date.now();
    guard?.();
    // Reopening the same step reuses the result. Explicit refresh can request new evidence.
    const cached=state.results.find(r=>r.action===input.action&&r.inputKey===inputKey);
    if(!input.refresh&&cached&&(input.action!=='topics'||now-cached.createdAt<2*60*60*1000&&cached.sources.every(s=>!s.expiresAt||s.expiresAt>now)))return cached;
    if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
    const sources:AccountCoachSource[]=[],notices:string[]=[];
    if(input.action==='topics'){
      try{
        const snapshot=await fetchCreativeHotlist(input.platform==='douyin'?'douyin-topics':'xiaohongshu-topics');c.check();
        if(snapshot.expiresAt<=Date.now())notices.push('读到的话题榜已过期，本次不采用；选题继续依据你的经历和素材。');
        else for(const item of snapshot.items.slice(0,18))sources.push({id:`hot_${sources.length}`,title:item.title,text:`${snapshot.sourceName}；${snapshot.window}；话题排名 ${item.rank}。仅为话题线索，未读取参考作品。`,url:safeUrl(item.url)||safeUrl(snapshot.sourceUrl),capturedAt:snapshot.fetchedAt,expiresAt:snapshot.expiresAt,kind:'hot'});
      }catch{c.check();notices.push('今日话题榜暂时未读到；不会补造热度，仍可从你的经历中推荐选题。');}
      const searchKey=getMiniMaxKey();
      if(searchKey)try{
        const query=`${input.experience!.slice(0,60)} ${input.audience!.slice(0,30)} ${input.platform==='douyin'?'抖音':'小红书'} 创作 经验`;
        const found=await searchCreativeReferences(searchKey,query,(url,init)=>minimaxFetch(searchKey,String(url),init));c.check();
        for(const row of found.slice(0,6))sources.push({id:`search_${sources.length}`,title:row.title,text:row.snippet,url:safeUrl(row.url),kind:'search',capturedAt:Date.now()});
      }catch{c.check();notices.push('公开搜索暂不可用，本次不把搜索结果当作选题依据。');}
      else notices.push('未配置公开搜索，当前只使用可读取的话题榜和你的资料。');
      for(const item of retrieveAccountKnowledge(state.knowledge,`${input.experience} ${input.audience} ${input.resources}`,5))sources.push({id:item.id,title:item.title,text:item.body.slice(0,4000),kind:'knowledge',capturedAt:item.createdAt});
    }
    if(input.action==='needs'&&collected){
      sources.push(...collected);notices.push('原话来自本人作品的浏览器可见评论；只分析实际读到的部分，需求判断仍需验证。');
    }
    if(input.action==='needs'&&!collected){
      const lines=Array.from(new Set(input.comments!.split(/\n+/).map(s=>s.trim()).filter(Boolean))).slice(0,60);
      lines.forEach((text,i)=>sources.push({id:`comment_${i+1}`,title:`用户提供的原话 ${i+1}`,text:text.slice(0,1000),kind:'comment',capturedAt:now}));
      notices.push('原话由你提供，尚未经平台核验；分析是待验证的需求判断。');
    }
    if(input.action==='outreach'){
      const overview=await listPublishOverview();c.check();
      // The repository scopes both local and API overviews to the active profile, including imported works without tasks.
      for(const item of overview.filter(i=>(!i.task?.profileId||i.task.profileId===input.profileId)&&i.record.url).slice(0,12)){
        const url=safeUrl(item.record.url);if(url)sources.push({id:item.record.id,title:item.task?.topic||item.record.title||'已有作品',text:'当前空间已保存的作品记录；不据此推断效果或收入。',url,capturedAt:now,kind:'work'});
      }
      if(!sources.length)notices.push('当前没有可引用的已保存作品链接，合作资料会明确标注案例待补充。');
      notices.push('只生成可编辑草稿，不会替你联系客户或发送消息。');
    }
    const provider=currentProvider();if(provider.name==='mock')throw Error(NO_PROVIDER_MSG);
    const rawResult=await completeStructured<unknown>({provider,tier:'pro',system:accountCoachPrompt(input.action),user:JSON.stringify({user:{experience:input.experience||c.profile.background,audience:input.audience,resources:input.resources||c.profile.resources,minutes:input.minutes,platform:input.platform,offer:input.offer,partner:input.partner},sources}),mockFallback:null,maxTokens:4200,validate:value=>{try{parseAccountCoachOutput(value,input.action,sources);return true;}catch{return false;}}});c.check();
    guard?.();
    const parsed=parseAccountCoachOutput(rawResult,input.action,sources);
    const result:AccountCoachResult={id:genId('coach'),profileId:input.profileId,action:input.action,createdAt:Math.max(Date.now(),...state.results.map(r=>r.createdAt+1)),inputKey,sources,notices,...parsed};
    guard?.();await addAsset({id:result.id,profileId:input.profileId,kind:'generated',type:'text',title:input.action==='topics'?'今日起号选题建议':input.action==='needs'?'读者需求分析':'合作资料草稿',body:JSON.stringify(result),tags:['account-coach-result',input.action],createdAt:result.createdAt});c.check();return result;
  }finally{locks.delete(key);}
}
export async function saveAccountKnowledge(raw:{profileId:string;title:string;body:string;sourceRecordId?:string}){
  const c=await context(raw?.profileId);
  if(typeof raw.title!=='string'||!raw.title.trim()||raw.title.length>160||typeof raw.body!=='string'||!raw.body.trim()||raw.body.length>10000)throw Error('请给这条经验起个简短名称，内容控制在10000字以内');
  if(raw.sourceRecordId!==undefined){const state=await readAccountCoach(raw.profileId);c.check();if(!state.results.some(r=>r.id===raw.sourceRecordId))throw Error('来源不属于当前空间，请重新读取');}
  const value={body:raw.body.trim(),...(raw.sourceRecordId?{sourceRecordId:raw.sourceRecordId}:{})},id='knowledge_'+digest([raw.profileId,raw.title.trim(),value]);
  await addAsset({id,profileId:raw.profileId,kind:'real',type:'text',title:raw.title.trim(),body:JSON.stringify(value),tags:['account-knowledge'],createdAt:Date.now()});c.check();return id;
}
export async function completeAccountJourneyStep(profileId:string,step:number):Promise<AccountJourney>{
  if(!Number.isInteger(step)||step<0||step>6)throw Error('请选择有效的起步步骤');
  const c=await context(profileId),key='journey:'+profileId;
  if(locks.has(key))throw Error('正在保存进度，请稍候');locks.add(key);
  try{const state=await readAccountCoach(profileId);c.check();const journey={startedAt:state.journey?.startedAt??Date.now(),completed:Array.from(new Set([...(state.journey?.completed??[]),step])).sort()};
    await addAsset({id:genId('journey'),profileId,kind:'real',type:'text',title:'用户确认的起步进度',body:JSON.stringify(journey),tags:['account-journey'],createdAt:Date.now()});c.check();return journey;
  }finally{locks.delete(key);}
}
