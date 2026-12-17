import {createHash} from 'node:crypto';
import {genId,discussTopics,fetchCreativeHotlist,hotSignalToCreativeSnapshot,retainTopicHistory,idParserFor,type TopicDiscovery,type TopicDirection,type Plan,type PlanTask,type CreativeGuidance,type CreativeHotSnapshot,type CreativeHotItem} from '@gravity/core';
import {getActiveProfile,getActiveProfileId,getLatestStrategy,getActivePlanBundle,getPlanTask,listAssets,listMediaAccounts,addAsset,saveSinglePlannedTask} from '../../repo';
import {readHotSignalsViaExtension} from '../../collection/hotSignalReader';
import {secureHandle} from '../../ipcSecurity';
import {chatMemoryContext} from '../../chat/memory/chatMemory';
import {assertSessionWork} from '../../sessionWork';
import {currentProvider,hasRealProvider,NO_PROVIDER_MSG} from '../../llmProvider';
import {trackGeneration} from '../../media/usage/generationActivity';
import {emitToRenderer} from '../../events';

import {selectableMaterial,validateMaterialSelection,materialSelectionTag} from '../../creative/materials/creativeMaterialSelection';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,32);
const locks=new Set<string>();
export function registerTopicDiscoveryIpc(){
 async function context(profileId:string){
  const session=chatMemoryContext();const check=()=>{assertSessionWork();if(session!==chatMemoryContext()||profileId!==getActiveProfileId())throw Error('工作空间已切换，请回原空间继续');};check();
  const profile=await getActiveProfile();check();if(!profile||profile.id!==profileId)throw Error('请先选择工作空间');
  const strategy=await getLatestStrategy(profileId);check();const confirmedStrategy=strategy?.confirmedAt?strategy:undefined;
  const assets=await listAssets();check();
  const contextKey=hash({profile,strategy:confirmedStrategy});
  const record=assets.filter(a=>a.profileId===profileId&&!a.deletedAt&&a.tags?.includes('topic-discovery')).sort((a,b)=>b.createdAt-a.createdAt)[0];
  let saved:TopicDiscovery|undefined;try{saved=JSON.parse(record?.body??'null')??undefined;}catch{}
  const state:TopicDiscovery=saved?.contextKey===contextKey?saved:{id:'new',profileId,contextKey,messages:[{role:'assistant',text:`我们可以沿用「${profile.name}」的已有方向。你这次想围绕什么找选题？也可以说“沿用当前方向”，我会先整理搜索范围给你确认。`} ]};
  return {profile,confirmedStrategy,assets,contextKey,state,check};
 }
 async function save(c:Awaited<ReturnType<typeof context>>,next:TopicDiscovery){
  c.check();const fresh=await context(c.profile.id);fresh.check();if(fresh.contextKey!==c.contextKey||fresh.state.id!==c.state.id)throw Error('方向或对话已更新，请重新读取');
  const state={...next,id:genId('topics')};const createdAt=Math.max(Date.now(),...c.assets.filter(a=>a.tags?.includes('topic-discovery')).map(a=>a.createdAt+1));
  await addAsset({id:state.id,profileId:c.profile.id,kind:'real',type:'text',title:'热点方向与结果',body:JSON.stringify(state),tags:['topic-discovery'],createdAt});c.check();return state;
 }
 async function locked<T>(profileId:string,work:()=>Promise<T>){if(locks.has(profileId))throw Error('正在处理这一步，请稍候');locks.add(profileId);try{return await work();}finally{locks.delete(profileId);}}
 type DiscoveryContext=Awaited<ReturnType<typeof context>>;
 type HotPlatform=TopicDirection['platform'];
 /**
  * 读取某个平台的热点与按方向搜索的相关作品。
  *
  * 确认方向时用方向平台；平台切换时也用同一段逻辑读取另一个平台，
  * 保证「登录态优先 → 公开榜兜底 → 搜索失败不阻断」只有一份实现。
  * 调用方决定是否把结果写进 TopicDiscovery；临时查看只返回、不保存。
  */
 async function readPlatformHot(c:DiscoveryContext,platform:HotPlatform,direction?:TopicDirection,query?:string){
  const notices:string[]=[];let snapshot:CreativeHotSnapshot|undefined;
  // 账号列表读失败不阻断热点读取：热点页仍可能已登录，只是无法核对账号身份。
  let account:Awaited<ReturnType<typeof listMediaAccounts>>[number]|undefined;
  try{account=(await listMediaAccounts()).find(a=>a.profileId===c.profile.id&&a.channel===platform&&!a.autoDisabled);}catch{}
  c.check();
  const expectedAccountId=account?idParserFor(platform)?.account(account.profileUrl??null)??undefined:undefined;
  // 优先读取用户已登录的创作中心热点页；插件不可用/未登录/页面不识别时回退公开榜。
  // 两条路径都失败时不伪造热点，页面会明确显示没有可用热点。
  try{
   const result=await readHotSignalsViaExtension(platform,expectedAccountId,account?.displayName);c.check();
   snapshot=hotSignalToCreativeSnapshot(result);c.check();
   notices.push(`已读取登录态创作中心：${snapshot.sourceName}`);
  }catch(pluginError){
   c.check();
   const reason=pluginError instanceof Error?pluginError.message.slice(0,120):'';
   // 插件失败原因必须保留：否则公开榜恰好过期时，用户只看到「榜单已过期」，
   // 会以为产品没有尝试读登录态页面，也不知道需要去浏览器登录。
   notices.push(`插件热点不可用${reason?`（${reason}）`:''}，已回退公开话题榜`);
   try{
    snapshot=await fetchCreativeHotlist(platform==='douyin'?'douyin-topics':'xiaohongshu-topics');c.check();
    if(snapshot.expiresAt<=Date.now()){snapshot=undefined;notices.push('公开榜已过期，本次没有可用的热点依据。');}
   }catch{c.check();notices.push('暂时未读到真实热点，本次没有可用的热点依据。');}
  }
  let relatedHot:CreativeHotSnapshot|undefined;
  // 按方向到平台搜索相关作品，而不是只看通用热榜；搜索失败不阻断已有热点。
  const searchQuery=(query??(direction?direction.keywords.slice(0,3).join(' '):'')).trim().slice(0,100);
  if(searchQuery)try{
   const result=await readHotSignalsViaExtension(platform,expectedAccountId,account?.displayName,searchQuery);c.check();
   const searched=hotSignalToCreativeSnapshot(result);
   if(searched.items.length)relatedHot=searched;
  }catch(error){
   c.check();
   notices.push(`按方向搜索相关热点未完成${error instanceof Error?`（${error.message.slice(0,100)}）`:''}，已继续使用现有资料。`);
  }
  return {snapshot,relatedHot,notices};
 }
 /** 热点直接创建任务：不经过模型建议；标题就是热点，角度只做“结合自己素材”的兜底。 */
 async function createHotspotTask(c:DiscoveryContext,item:CreativeHotItem,snapshot:CreativeHotSnapshot){
  const s=c.state;if(!s.direction)throw Error('请先确认热点方向');
  const key=hash([c.profile.id,s.id,item.id]),taskId=`topic_${key}`,kind=s.direction.platform==='douyin'?'video':'image';
  const existing=await getPlanTask(taskId);c.check();
  const done=c.assets.some(a=>a.id===`topic_done_${key}`);if(existing&&done)return {taskId,kind};
  const bundle=await getActivePlanBundle();c.check();
  if(!bundle&&!c.confirmedStrategy)throw Error('请先在“开始”确认赛道与方向，再把热点安排为任务');
  if(existing&&existing.planId!==bundle?.plan.id)throw Error('热点已安排到原计划，请先查看原任务');
  const date=new Date().toLocaleDateString('en-CA');
  const plan:Plan=bundle?.plan??{id:`topic_plan_${key}`,profileId:c.profile.id,strategyId:c.confirmedStrategy!.id,startDate:date,days:1,rationale:'用户从热点发现选择热点后安排单篇内容',createdAt:Date.now()};
  const angle=`结合当前方向，从自己的真实经历和素材切入热点「${item.title}」，不照搬平台原文。`.slice(0,400);
  const task:PlanTask={id:taskId,profileId:c.profile.id,planId:plan.id,date,channel:s.direction.platform,format:kind==='video'?'video_script':'note',topic:item.title.slice(0,200),angle,goal:s.direction.summary,status:'todo'};
  const evidence={direction:s.direction,reason:`用户从热点发现选择的当前热点（${snapshot.sourceName}）。`,snapshot:{...snapshot,items:[item]}};
  const guidance:CreativeGuidance={purpose:c.profile.kind==='personal'?'account':'product',platform:s.direction.platform,background:(c.profile.kind==='personal'?c.profile.background:c.profile.problem)?.slice(0,1500)||'背景待补充',audience:s.direction.audience,goal:s.direction.summary,resources:s.direction.resources,presence:'hands',direction:c.profile.kind==='personal'?'record':'demonstrate',effect:'result',preferences:angle};
  const fresh=await context(c.profile.id);fresh.check();if(fresh.contextKey!==c.contextKey||fresh.state.id!==s.id)throw Error('方向已变化，请重新确认');
  if(!existing){await saveSinglePlannedTask(plan,task);c.check();}
  for(const record of [
   {id:`topic_evidence_${key}`,title:'这条内容的选题依据',body:JSON.stringify(evidence),tags:['topic-discovery-evidence','account-task-inspiration',kind]},
   {id:`topic_guidance_${key}`,title:'用户确认的选题方向',body:JSON.stringify(guidance),tags:['creative-guidance',kind]},
   {id:`topic_materials_${key}`,title:'热点任务候选素材',body:JSON.stringify({media:[],documents:[]}),tags:[materialSelectionTag(kind)]},
   {id:`topic_done_${key}`,title:'热点任务已创建',body:taskId,tags:['topic-discovery-created']}
  ]){c.check();await addAsset({...record,taskId,profileId:c.profile.id,kind:'real',type:'text',createdAt:Date.now()});}
  emitToRenderer('plan:event',{type:'changed'});return {taskId,kind};
 }
 const materials=(c:Awaited<ReturnType<typeof context>>)=>c.assets.filter(a=>!a.deletedAt&&a.profileId===c.profile.id&&selectableMaterial(a)).slice(0,60).map(a=>({id:a.id,title:a.title.slice(0,160),type:a.type}));
 secureHandle('topics:state',async(_e,profileId:string)=>(await context(profileId)).state);
 secureHandle('topics:turn',(_e,profileId:string,revision:string,requestId:string,message:string)=>trackGeneration(()=>locked(profileId,async()=>{
  if(typeof message!=='string'||!message.trim()||message.length>2000||typeof requestId!=='string'||!/^[\w-]{1,100}$/.test(requestId))throw Error('请用2000字以内说说想法');
  const c=await context(profileId);if(c.state.requestId===requestId&&c.state.requestText===message.trim())return c.state;
  if(c.state.id!==revision)throw Error('对话已更新，请重新读取');if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
  const messages=[...c.state.messages,{role:'user' as const,text:message.trim()}];
  const reply=await discussTopics(currentProvider(),{profile:c.profile,strategy:c.confirmedStrategy,materials:materials(c),previousDirection:c.state.direction,messages:messages.slice(-16)});c.check();
  return save(c,{...c.state,messages:[...messages,{role:'assistant' as const,text:reply.message}].slice(-60),direction:reply.direction,confirmed:false,suggestions:undefined,sources:undefined,snapshot:undefined,notices:undefined,requestId,requestText:message.trim()});
 }))());
 secureHandle('topics:confirm',(_e,profileId:string,revision:string,refresh=false)=>trackGeneration(()=>locked(profileId,async()=>{
  const c=await context(profileId);if(c.state.id!==revision||!c.state.direction)throw Error('请先通过对话确认搜索方向');
  if(typeof refresh!=='boolean')throw Error('刷新参数无效');
  // 热点发现只负责“看热点”：不再调用 LLM 生成选题建议，也不做公开网页搜索。
  // 已保存的热点必须仍在有效期内才直接复用；两三天前的榜单看起来像“现在的热点”，
  // 会被用户当成当前趋势（产品要求：过期就重新获取）。
  const fresh=[c.state.snapshot,c.state.relatedHot].some(s=>!!s&&s.expiresAt>Date.now());
  if(!refresh&&c.state.confirmed&&fresh)return c.state;
  const direction=c.state.direction,notices:string[]=[];
  const {snapshot,relatedHot,notices:hotNotices}=await readPlatformHot(c,direction.platform,direction);
  notices.push(...hotNotices);
  const history=retainTopicHistory([...(c.state.history??[]),...(c.state.snapshot?[c.state.snapshot]:[]),...(relatedHot?[relatedHot]:[])]);
  return save(c,{...c.state,confirmed:true,suggestions:undefined,sources:undefined,snapshot,relatedHot,history,notices:[...new Set(notices)]});
 }))());
 // 临时查看另一个平台的热点：只读、不保存、不触发 LLM 选题分析。
 secureHandle('topics:platform-hot',(_e,profileId:string,revision:string,platform:string)=>trackGeneration(()=>locked(profileId,async()=>{
  if(platform!=='xiaohongshu'&&platform!=='douyin')throw Error('热点平台不合法');
  const c=await context(profileId);if(c.state.id!==revision)throw Error('方向已更新，请重新读取');
  // 另一个平台带上赛道名再搜：只给「上线/检查」会被抖音理解成车辆年检；
  // 赛道名（例：独立开发）是现成的领域上下文，不用额外调模型。
  const track=(c.confirmedStrategy&&'trackName' in c.confirmedStrategy?c.confirmedStrategy.trackName:c.profile.name).replace(/[/／]+/g,' ').trim();
  const keywords=c.state.direction?.keywords.slice(0,3).join(' ').trim()??'';
  const query=[track,keywords].filter(Boolean).join(' ').slice(0,100)||(c.state.direction?.keywords.join(' ').trim()??'');
  const hot=await readPlatformHot(c,platform,c.state.direction,query);c.check();
  return {platform,...hot,fetchedAt:Date.now()};
 }))());
 secureHandle('topics:createHotspotTask',(_e,profileId:string,revision:string,itemId:string)=>locked(profileId,async()=>{
  if(typeof itemId!=='string'||!itemId||itemId.length>500)throw Error('请选择一个热点');
  const c=await context(profileId),s=c.state;
  if(s.id!==revision||!s.confirmed||!s.direction)throw Error('请先确认方向并读取热点');
  const fromSnapshot=s.snapshot?.items.find(item=>item.id===itemId);
  const fromRelated=s.relatedHot?.items.find(item=>item.id===itemId);
  const found=fromSnapshot??fromRelated;
  const owner=fromSnapshot?s.snapshot:s.relatedHot;
  if(!found||!owner)throw Error('热点已更新，请重新选择');
  return createHotspotTask(c,found,owner);
 }));
 secureHandle('topics:createTask',(_e,profileId:string,revision:string,suggestionId:string)=>locked(profileId,async()=>{
  const c=await context(profileId),s=c.state;if(s.id!==revision||!s.confirmed||!s.direction)throw Error('请先确认方向并选择当前建议');
  const suggestion=s.suggestions?.find(t=>t.id===suggestionId);if(!suggestion)throw Error('选题已更新，请重新选择');
  const key=hash([profileId,s.id,suggestion.id]),taskId=`topic_${key}`,kind=s.direction.platform==='douyin'?'video':'image';
  const existing=await getPlanTask(taskId);c.check();
  const done=c.assets.some(a=>a.id===`topic_done_${key}`);if(existing&&done)return {taskId,kind};
  const bundle=await getActivePlanBundle();c.check();
  if(!bundle&&!c.confirmedStrategy)throw Error('请先在“开始”确认赛道与方向，再把选题安排为任务');
  if(existing&&existing.planId!==bundle?.plan.id)throw Error('选题已安排到原计划，请先查看原任务');
  const date=new Date().toLocaleDateString('en-CA');
  const plan:Plan=bundle?.plan??{id:`topic_plan_${key}`,profileId,strategyId:c.confirmedStrategy!.id,startDate:date,days:1,rationale:'用户确认选题后安排单篇内容',createdAt:Date.now()};
  const selected=validateMaterialSelection(suggestion.materialIds,c.assets);
  const task:PlanTask={id:taskId,profileId,planId:plan.id,date,channel:s.direction.platform,format:kind==='video'?'video_script':'note',topic:suggestion.title,angle:suggestion.angle,goal:s.direction.summary,status:'todo'};
  const sourceItems=[...(s.relatedHot?.items??[]),...(s.snapshot?.items??[])].filter(i=>suggestion.sourceIds.includes(i.id));
  const sourceSnapshot=s.relatedHot?.items.some(i=>suggestion.sourceIds.includes(i.id))?s.relatedHot:s.snapshot;
  const evidence={direction:s.direction,reason:suggestion.reason,sources:s.sources?.filter(x=>suggestion.sourceIds.includes(x.id)),snapshot:sourceItems.length?{...sourceSnapshot!,items:sourceItems}:undefined};
  const guidance:CreativeGuidance={purpose:c.profile.kind==='personal'?'account':'product',platform:s.direction.platform,background:(c.profile.kind==='personal'?c.profile.background:c.profile.problem)?.slice(0,1500)||'背景待补充',audience:s.direction.audience,goal:s.direction.summary,resources:s.direction.resources,presence:'hands',direction:c.profile.kind==='personal'?'record':'demonstrate',effect:'result',preferences:suggestion.angle};
  const fresh=await context(profileId);fresh.check();if(fresh.contextKey!==c.contextKey||fresh.state.id!==s.id)throw Error('方向已变化，请重新确认');
  if(!existing){await saveSinglePlannedTask(plan,task);c.check();}
  for(const record of [
   {id:`topic_evidence_${key}`,title:'这条内容的选题依据',body:JSON.stringify(evidence),tags:['topic-discovery-evidence','account-task-inspiration',kind]},
   {id:`topic_guidance_${key}`,title:'用户确认的选题方向',body:JSON.stringify(guidance),tags:['creative-guidance',kind]},
   {id:`topic_materials_${key}`,title:'选题建议的候选素材',body:JSON.stringify({media:selected,documents:[]}),tags:[materialSelectionTag(kind)]},
   {id:`topic_done_${key}`,title:'选题任务已创建',body:taskId,tags:['topic-discovery-created']}
  ]){c.check();await addAsset({...record,taskId,profileId,kind:'real',type:'text',createdAt:Date.now()});}
  emitToRenderer('plan:event',{type:'changed'});return {taskId,kind};
 }));
}
