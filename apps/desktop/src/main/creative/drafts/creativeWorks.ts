import {readHotSignalsViaExtension} from '../../collection/hotSignalReader';
import {idParserFor} from '@gravity/core';
import {getMiniMaxAccess} from '../../media/providers/minimaxAccess';
import {minimaxFetch} from '../../media/providers/minimaxTransport';
import {searchCreativeReferences,type CreativeSearchResult} from '@gravity/core';
import {referenceSearchErrorMessage} from "../../research/references/platformReferenceErrors";
import {searchPlatformReferences,openPlatformReference,readDouyinPlayerEvidence} from '../../research/references/platformReferenceSearch';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { app } from 'electron';
import { join } from 'node:path';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import {genId,compactCreativeWorkQuery,broadenCreativeWorkQueries,fallbackCreativeWorkQueries,creativeWorkUrl,creativeBorrowOptions,recommendCreativeWorks,type CreativeWork,type CreativeWorkSet,type CreativeWorkChoice,type CreativeKind,type CreativeGuidance,type Asset,type CreativeHotSnapshot} from '@gravity/core';
import {secureHandle} from '../../ipcSecurity';
import {getActiveProfileId,getPlanTask,listAssets,listMediaAccounts,addAsset} from '../../repo';
import {assertSessionWork} from '../../sessionWork';
import {draftTaskError} from '../../agent/draftTaskGuard';
import {currentProvider,hasRealProvider,NO_PROVIDER_MSG} from '../../llmProvider';
import {readPublicReference,mediaExtension} from '../../research/references/creativeReferenceDownload';
import {parsePublicWorkEvidence} from '../materials/creativeWorkEvidence';
import {trackGeneration} from '../../media/usage/generationActivity';
const locks=new Set<string>();
const latest=(assets:Asset[],taskId:string,kind:CreativeKind,tag:string)=>assets.filter(a=>a.taskId===taskId&&a.tags?.includes(tag)&&a.tags.includes(kind)).sort((a,b)=>b.createdAt-a.createdAt)[0];
export function readCreativeWorkChoice(assets:Asset[],taskId:string,kind:CreativeKind,guidance?:CreativeGuidance,topic?:string):CreativeWorkChoice|undefined {
 const a=latest(assets,taskId,kind,'creative-work-choice');if(!a)return;
 const choice=JSON.parse(a.body??'null') as CreativeWorkChoice|null;if(!choice)return;
 if(JSON.stringify(choice.guidance)!==JSON.stringify(guidance)||topic!==undefined&&choice.topic!==topic)throw Error('创作条件已改变，请重新推荐并选择作品');
 if(!choice.advice?.work?.id||!Object.hasOwn(creativeBorrowOptions,choice.borrow))throw Error('参考选择损坏，请重新选择');
 return choice;
}
type GuidanceReader=(assets:Asset[],taskId:string,kind:CreativeKind)=>CreativeGuidance|undefined;
 async function context(taskId:string,kind:CreativeKind){
  const profile=getActiveProfileId(),task=await getPlanTask(taskId);assertSessionWork();
  if(!profile||!task||!['image','video'].includes(kind)||(kind==='video')!==(task.format==='video_script'))throw Error('请选择对应的创作任务');
  const problem=await draftTaskError(task);if(problem)throw Error(problem);
  const check=()=>{assertSessionWork();if(profile!==getActiveProfileId())throw Error('工作空间已切换');};check();return {profile,task,check};
 }
export async function recommendTaskWorks(taskId:string,kind:CreativeKind,platformOnly:boolean,readGuidance:GuidanceReader,fallback?:CreativeGuidance){return trackGeneration(async()=>{
  const c=await context(taskId,kind),lock=c.profile+':'+taskId;if(locks.has(lock))throw Error('正在推荐作品，请稍候');locks.add(lock);
  try{
   const assets=await listAssets();c.check();const guidance=fallback??readGuidance(assets,taskId,kind);
   if(!guidance||guidance.platform!==c.task.channel)throw Error('请先确认与任务平台一致的创作方向');
   if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
   const candidates:CreativeWork[]=[],notices:string[]=[],seen=new Set<string>();
   const push=(w:CreativeWork)=>{const key=w.url?new URL(w.url).pathname.replace(/\/$/,'').split('/').pop()!:w.id;if(!seen.has(key)){seen.add(key);candidates.push(w);}};
   for(const a of assets.filter(a=>a.source==='reference'&&a.type===kind&&!a.tags?.includes('placeholder')).sort((a,b)=>Number(b.taskId===taskId)-Number(a.taskId===taskId)||b.createdAt-a.createdAt).slice(0,20)){
    const url=a.sourceMeta?.platformUrl?creativeWorkUrl(a.sourceMeta.platformUrl,guidance.platform):undefined;if(!url&&(platformOnly||!a.filePath))continue;

    push({id:a.id,referenceId:a.filePath?a.id:undefined,localFile:a.filePath,title:a.title,url,kind,source:'library',fetchedAt:a.sourceMeta?.collectedAt??a.createdAt,summary:(a.body??'').slice(0,800),readStatus:a.filePath?'原文件已导入，选择后读取画面':'已收藏的链接，尚未读取原媒体'});
   }
   const snapshots=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-hot-snapshot')).sort((a,b)=>b.createdAt-a.createdAt);
   for(const a of snapshots.slice(0,4)){
    const s=JSON.parse(a.body!) as CreativeHotSnapshot;if(s.platform!==guidance.platform||s.expiresAt<=Date.now())continue;
    for(const item of s.items.filter(i=>i.kind===kind).slice(0,20)){
     const url=creativeWorkUrl(item.url,guidance.platform);if(!url)continue;
     push({id:genId('work'),title:item.title,url,kind,source:'hotlist',fetchedAt:s.fetchedAt,summary:'榜单作品；尚未读取原媒体',readStatus:'仅有作品数据，选择后读取画面',observation:{sourceUrl:s.sourceUrl,capturedAt:s.fetchedAt,publishedAt:item.publishedAt,author:item.author,metrics:Object.fromEntries(Object.entries(item.metrics).filter(([,v])=>v!==undefined)) as Record<string,number>,scope:s.sourceName+'；'+s.window+'；来源榜第'+item.rank+'位'}});
    }
   }
   const diagnostics:{source:string;query:string;returned:number;accepted:number}[]=[];
   let platformAvailable=true, publicAvailable=true;
   const platform=guidance.platform;
   let extensionAvailable=platform==='douyin'||platform==='xiaohongshu';
   const canSearch=()=>platformAvailable||publicAvailable||extensionAvailable;
   const accept=(rows:CreativeSearchResult[],source:string,term:string)=>{
    const before=candidates.length;
    for(const item of rows){
     const url=creativeWorkUrl(item.url,guidance.platform);
     if(!url||kind==='video'&&guidance.platform==='douyin'&&new URL(url).pathname.startsWith('/note/'))continue;
     push({id:genId('work'),title:item.title,url,kind,source:'search',fetchedAt:Date.now(),summary:item.snippet,readStatus:source==='public-index'?'公开索引收录的原作链接，尚未分析内容':'平台搜索候选，可在 Gravity 参考窗口查看；内容尚未分析'});
    }
    diagnostics.push({source:source+':'+guidance.platform,query:term,returned:rows.length,accepted:candidates.length-before});
    return candidates.length>before;
   };
   const sites={douyin:'www.douyin.com/video/',xiaohongshu:'xiaohongshu.com/explore/',bilibili:'www.bilibili.com/video/',zhihu:'zhihu.com'};
   const search=async(term:string)=>{
    if(extensionAvailable&&(platform==='douyin'||platform==='xiaohongshu')){
     try{
      const accounts=await listMediaAccounts();
      const account=accounts.find(a=>a.profileId===c.profile&&a.channel===platform&&!a.autoDisabled);
      c.check();
      const result=await readHotSignalsViaExtension(platform,account?idParserFor(platform)?.account(account.profileUrl??null)??undefined:undefined,account?.displayName,term);
      c.check();
      let found=0;
      for(const row of result.items){
       const url=typeof row.url==='string'?creativeWorkUrl(row.url,platform):undefined;
       if(!url||platform==='douyin'&&kind==='video'&&new URL(url).pathname.startsWith('/note/'))continue;
       found++;
       push({id:genId('work'),title:row.title,url,kind,source:'search',fetchedAt:result.capturedAt,summary:row.title,readStatus:'已从浏览器插件读取平台作品卡片，原片待查看',...(row.heatValue===undefined?{}:{observation:{sourceUrl:result.sourcePage,capturedAt:result.capturedAt,metrics:{heat:row.heatValue},scope:result.sourceName+' · 页面显示的热度'}})});
      }
      diagnostics.push({source:'connected-browser:'+platform,query:term,returned:result.items.length,accepted:found});
      if(found)return;
     }catch{c.check();extensionAvailable=false;}
    }
    if(platformAvailable){
     try{const rows=await searchPlatformReferences(c.profile,guidance.platform,term,c.check);c.check();
      if(accept(rows,'platform-web',term))return;
     }catch(error){c.check();platformAvailable=false;notices.push(referenceSearchErrorMessage(error,guidance.platform));}
    }
    if(!publicAvailable)return;
    const key=getMiniMaxAccess();
    if(!key){publicAvailable=false;return;}
    try{
     const rows=await searchCreativeReferences(key,term+' site:'+sites[guidance.platform],(url,init)=>minimaxFetch(key,String(url),init));
     c.check();accept(rows,'public-index',term);
    }catch{c.check();publicAvailable=false;notices.push('公开网页检索暂不可用，请检查 Gravity 搜索服务的连接和权限。');}
   };
   await search(compactCreativeWorkQuery(c.task.topic));
   let broadened=false;
   const broaden=async()=>{
    if(broadened||!canSearch())return;broadened=true;
    const input={topic:fallback?.preferences||c.task.topic,guidance,kind};let queries:string[];
    try{queries=await broadenCreativeWorkQueries(currentProvider(),input);c.check();}
    catch{c.check();queries=fallbackCreativeWorkQueries(input);}
    for(const query of queries){await search(query);c.check();if(!canSearch())break;}
    if(canSearch())notices.push('已扩大到相似场景和表达方式；推荐会说明可借鉴之处与题材差异。');
   };
   if(fallback||candidates.length<3)await broaden();
   // 给刚检索的作品保留位置，避免旧素材/榜单占满24条候选。
   const preferred=[...candidates.filter(w=>w.source==='library').slice(0,8),...candidates.filter(w=>w.source==='hotlist').slice(0,4),...candidates.filter(w=>w.source==='search').slice(0,12)];
   const candidatePool=[...preferred,...candidates.filter(w=>!preferred.includes(w))].slice(0,24);
   const playerReads=new Set<string>();
   const collectPlayerEvidence=async(work:CreativeWork)=>{
    if(!work.url||playerReads.has(work.url)||work.observation&&Object.keys(work.observation.metrics).length)return;
    playerReads.add(work.url);
    const observation=await readDouyinPlayerEvidence(work.url,c.check);
    if(observation)work.observation=observation;
   };
   // Bounded anonymous public reads; failure never synthesizes engagement.
   await Promise.allSettled(candidatePool.filter(w=>w.url&&!w.observation).slice(0,4).map(async w=>{
    try{
     if(platform==='douyin'&&kind==='video'){await collectPlayerEvidence(w);c.check();if(w.observation)return;}
     const page=await readPublicReference(w.url!,2*1024*1024);c.check();
     if(!/html/.test(page.type))return;
     if(!creativeWorkUrl(page.url,guidance.platform)||new URL(page.url).pathname.replace(/\/$/,'').split('/').pop()!==new URL(w.url!).pathname.replace(/\/$/,'').split('/').pop())return;
     w.observation=parsePublicWorkEvidence(page.bytes.toString('utf8'),page.url,kind);
    }catch{c.check();w.readStatus+='；公开页面未提供可读取指标';}
   }));c.check();
   let items=await recommendCreativeWorks(currentProvider(),{guidance,kind,topic:fallback?.preferences||c.task.topic,strictBrief:!!fallback,candidates:candidatePool,resources:assets.filter(a=>a.source!=='reference'&&!!a.filePath).slice(0,12).map(a=>a.title)});c.check();
   if(!items.length&&!broadened&&canSearch()){
    await broaden();c.check();
    items=await recommendCreativeWorks(currentProvider(),{guidance,kind,topic:fallback?.preferences||c.task.topic,strictBrief:!!fallback,candidates:candidates.slice(-24),resources:assets.filter(a=>a.source!=='reference'&&!!a.filePath).slice(0,12).map(a=>a.title)});c.check();
   }
   const currentAssets=await listAssets();c.check();
   if(JSON.stringify(fallback??readGuidance(currentAssets,taskId,kind))!==JSON.stringify(guidance))throw Error('创作方向已改变，请重新推荐');
   if(candidates.length&&!items.length)notices.push(`已找到 ${candidates.length} 条作品候选，但适配筛选尚未选出推荐。`);
   if(platform==='douyin'&&kind==='video'){
    await Promise.allSettled(items.slice(0,3).map(({work})=>collectPlayerEvidence(work)));c.check();
   }
   for(const item of items){
    if(!item.work.coverUrl)continue;
    try{const cover=await readPublicReference(item.work.coverUrl,2*1024*1024);c.check();const ext=mediaExtension(cover.bytes,'image');if(!ext)continue;
     const dir=join(app.getPath('userData'),'assets',c.profile,'reference-covers');mkdirSync(dir,{recursive:true});
     const path=join(dir,createHash('sha256').update(cover.bytes).digest('hex')+ext);writeFileSync(path,cover.bytes,{mode:0o600});item.work.coverPath=await checkedAssetPath(join(app.getPath('userData'),'assets',c.profile),path);c.check();
    }catch{c.check();/* 封面失败不影响真实视频预览。 */}
   }
   const set:CreativeWorkSet={id:genId('works'),taskId,kind,guidance,topic:c.task.topic,createdAt:Date.now(),items,notices,diagnostics};
   await addAsset({id:set.id,taskId,profileId:c.profile,kind:'real',type:'text',title:guidance.purpose==='product'?'产品作品推荐':'起号作品推荐',body:JSON.stringify(set),tags:['creative-work-set',kind],createdAt:set.createdAt});c.check();return set;
  }finally{locks.delete(lock);}
 })();
}
export function registerCreativeWorksIpc(readGuidance:(assets:Asset[],taskId:string,kind:CreativeKind)=>CreativeGuidance|undefined, fetchReference?:(taskId:string,kind:CreativeKind,url:string,title:string,resolvedMediaUrl?:string)=>Promise<string>){
 async function withPreview(set:CreativeWorkSet,assets:Asset[],profile:string):Promise<CreativeWorkSet>{
  const items=await Promise.all(set.items.map(async advice=>{
   const work=advice.work;
   const preview=assets.filter(a=>a.taskId===set.taskId&&a.tags?.includes('creative-work-preview')&&a.tags.includes(set.kind)).sort((a,b)=>b.createdAt-a.createdAt).map(a=>{try{return JSON.parse(a.body!);}catch{return null;}}).find(p=>p?.setId===set.id&&p?.workId===work.id);
   const reference=assets.find(a=>a.id===(preview?.referenceId??work.referenceId)&&a.source==='reference'&&a.type===set.kind&&a.filePath);
   if(reference){try{await checkedAssetPath(join(app.getPath('userData'),'assets',profile),reference.filePath!);return {...advice,work:{...work,referenceId:reference.id,localFile:reference.filePath}};}catch{/* Unavailable files cannot be selected. */}}
   return {...advice,work:{...work,referenceId:undefined,localFile:undefined,webPreviewOpened:preview?.webPreviewOpened===true}};
  }));return {...set,items,notices:set.notices.map(notice=>referenceSearchErrorMessage(notice,set.guidance.platform))};
 }
 secureHandle('creative:previewWork',(_e,taskId:string,kind:CreativeKind,setId:string,workId:string)=>trackGeneration(async()=>{
  const c=await context(taskId,kind),key=c.profile+':'+taskId;
  if(locks.has(key))throw Error('正在读取作品，请稍候');locks.add(key);
  try{
   const assets=await listAssets();c.check();const asset=assets.find(a=>a.id===setId&&a.taskId===taskId&&a.tags?.includes('creative-work-set')&&a.tags.includes(kind));
   if(!asset)throw Error('推荐不属于当前任务');
   const set=await withPreview(JSON.parse(asset.body!),assets,c.profile),work=set.items.find(i=>i.work.id===workId)?.work;c.check();
   if(!work||set.topic!==c.task.topic||JSON.stringify(set.guidance)!==JSON.stringify(readGuidance(assets,taskId,kind)))throw Error('创作方向已改变，请重新推荐');
   if(work.localFile)return work;
   if(work.url&&creativeWorkUrl(work.url,c.task.channel)){
    await openPlatformReference(c.profile,c.task.channel,work.url,c.check);c.check();
    const after=await listAssets();c.check();const freshTask=await getPlanTask(taskId);c.check();
    if(freshTask?.topic!==set.topic||JSON.stringify(set.guidance)!==JSON.stringify(readGuidance(after,taskId,kind)))throw Error('创作方向已改变，请重新推荐');
    await addAsset({id:genId('work_preview'),taskId,profileId:c.profile,kind:'real',type:'text',title:'已打开平台参考窗口',body:JSON.stringify({setId,workId,webPreviewOpened:true}),tags:['creative-work-preview',kind],createdAt:Date.now()});c.check();
    return {...work,webPreviewOpened:true};
   }
   if(!fetchReference||!work.url)throw Error('暂无可预览的作品，请导入原文件');
   const referenceId=await fetchReference(taskId,kind,work.url,work.title);c.check();
   const fresh=await listAssets();c.check();const task=await getPlanTask(taskId);c.check();
   if(task?.topic!==set.topic||JSON.stringify(set.guidance)!==JSON.stringify(readGuidance(fresh,taskId,kind)))throw Error('创作方向已改变，原文件已保存，请重新推荐');
   const reference=fresh.find(a=>a.id===referenceId&&a.type===kind&&a.source==='reference'&&a.filePath);
   if(!reference)throw Error('未能读取原媒体，请导入参考原文件后重试');
   await checkedAssetPath(join(app.getPath('userData'),'assets',c.profile),reference.filePath!);c.check();
   await addAsset({id:genId('work_preview'),taskId,profileId:c.profile,kind:'real',type:'text',title:'参考原媒体预览',body:JSON.stringify({setId,workId,referenceId}),tags:['creative-work-preview',kind],createdAt:Date.now()});c.check();
   return {...work,referenceId,localFile:reference.filePath};
  }finally{locks.delete(key);}
 })());
 secureHandle('creative:clearWork',async(_e,taskId:string,kind:CreativeKind)=>{
  const c=await context(taskId,kind),assets=await listAssets();c.check();
  const previous=latest(assets,taskId,kind,'creative-work-choice');
  await addAsset({id:genId('choice'),taskId,kind:'real',type:'text',title:'本次不使用参考作品',body:'null',profileId:c.profile,tags:['creative-work-choice',kind],createdAt:Math.max(Date.now(),(previous?.createdAt??0)+1)});
 });
 secureHandle('creative:workState',async(_e,taskId:string,kind:CreativeKind)=>{
  const c=await context(taskId,kind),assets=await listAssets();c.check();const a=latest(assets,taskId,kind,'creative-work-set');
  let choice:CreativeWorkChoice|undefined,error:string|undefined;try{choice=readCreativeWorkChoice(assets,taskId,kind,readGuidance(assets,taskId,kind),c.task.topic);}catch(e){error=(e as Error).message;}
  const set=a?await withPreview(JSON.parse(a.body!),assets,c.profile):undefined;c.check();return {set,choice,error};
 });
 secureHandle('creative:recommendWorks',(_e,taskId:string,kind:CreativeKind,platformOnly=false)=>recommendTaskWorks(taskId,kind,platformOnly,readGuidance));
 secureHandle('creative:chooseWork',async(_e,taskId:string,kind:CreativeKind,setId:string,workId:string,borrow:string)=>{
  const c=await context(taskId,kind),assets=await listAssets();c.check();
  if(!Object.hasOwn(creativeBorrowOptions,borrow))throw Error('请选择想借鉴的部分');
  const asset=assets.find(a=>a.id===setId&&a.taskId===taskId&&a.tags?.includes('creative-work-set')&&a.tags.includes(kind));if(!asset)throw Error('推荐不属于当前任务');
  const set=await withPreview(JSON.parse(asset.body!),assets,c.profile),advice=set.items.find(i=>i.work.id===workId);c.check();
  if(!advice||set.topic!==c.task.topic||JSON.stringify(set.guidance)!==JSON.stringify(readGuidance(assets,taskId,kind)))throw Error('条件已改变或作品不存在，请重新推荐');
  if((!advice.work.localFile||!advice.work.referenceId)&&!advice.work.webPreviewOpened)throw Error('请先加载并查看参考原媒体，再选择借鉴方式');
  const choice:CreativeWorkChoice={setId,guidance:set.guidance,topic:set.topic,advice,borrow:borrow as CreativeWorkChoice['borrow']};
  await addAsset({id:genId('work_choice'),taskId,profileId:c.profile,kind:'real',type:'text',title:'用户确认的作品与借鉴部分',body:JSON.stringify(choice),tags:['creative-work-choice',kind],createdAt:Date.now()});c.check();return choice;
 });
}
