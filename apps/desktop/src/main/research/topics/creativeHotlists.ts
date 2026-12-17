import { createHash } from 'node:crypto';
import { genId, HOT_SOURCES, fetchCreativeHotlist, fetchDouyinClientToken, type Asset, type CreativeKind, type CreativeHotSource, type CreativeHotSnapshot, type CreativeHotEvidence } from '@gravity/core';
import { secureHandle } from '../../ipcSecurity';
import { getActiveProfileId, getPlanTask, listAssets, addAsset } from '../../repo';
import { assertSessionWork } from '../../sessionWork';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { getCreativeHotCredentials, setCreativeHotCredentials, clearCreativeHotCredentials } from '../../secrets';
const tokenCache=new Map<string,{token:string;expiresAt:number}>();
const inFlight=new Set<string>();
async function context(taskId:string,kind:CreativeKind){
 const profileId=getActiveProfileId(),task=await getPlanTask(taskId);assertSessionWork();
 if(!profileId||!task||!['image','video'].includes(kind)||(kind==='video')!==(task.format==='video_script'))throw Error('请选择当前工作空间的创作任务');
 const error=await draftTaskError(task);if(error)throw Error(error);
 const check=()=>{assertSessionWork();if(profileId!==getActiveProfileId())throw Error('工作空间已切换，请重新读取榜单');};check();return {profileId,task,check};
}
export function readCreativeHotEvidence(assets:Asset[],taskId:string,kind:CreativeKind,now=Date.now()):CreativeHotEvidence|undefined {
 const saved=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-hot-selection')&&a.tags.includes(kind)).sort((a,b)=>b.createdAt-a.createdAt)[0];
 if(!saved)return;
 const value=JSON.parse(saved.body??'null') as CreativeHotEvidence|null;if(!value)return;
 if(!value.item?.id||!value.snapshot?.id||!Number.isFinite(value.snapshot.expiresAt))throw Error('榜单依据损坏，请重新选择');
 if(value.snapshot.expiresAt<=now)throw Error('选中的榜单依据已过期，请刷新并重新选择，或明确取消榜单依据');
 return value;
}
export function registerCreativeHotlistIpc(){
 secureHandle('creative:hotStatus',()=>{assertSessionWork();return {douyin:!!getCreativeHotCredentials('douyin'),wellbyte:!!getCreativeHotCredentials('wellbyte')};});
 secureHandle('creative:hotCredentials',(_e,provider:'douyin'|'wellbyte',value:{clientKey?:string;secret:string}|null)=>{assertSessionWork();if(value===null)clearCreativeHotCredentials(provider);else setCreativeHotCredentials(provider,value);tokenCache.clear();});
 secureHandle('creative:hotState',async(_e,taskId:string,kind:CreativeKind)=>{
  const c=await context(taskId,kind),assets=await listAssets();c.check();
  const snapshots=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-hot-snapshot')&&a.tags.includes(kind)).sort((a,b)=>b.createdAt-a.createdAt).slice(0,6).map(a=>JSON.parse(a.body!) as CreativeHotSnapshot);
  let selected:CreativeHotEvidence|undefined,selectionError:string|undefined;try{selected=readCreativeHotEvidence(assets,taskId,kind);}catch(e){selectionError=(e as Error).message;}
  return {snapshots,selected,selectionError};
 });
 secureHandle('creative:hotRefresh',async(_e,taskId:string,kind:CreativeKind,source:CreativeHotSource,query='')=>{
  const c=await context(taskId,kind);if(!Object.hasOwn(HOT_SOURCES,source)||HOT_SOURCES[source].platform!==c.task.channel)throw Error('榜单平台必须与任务一致');
  if(typeof query!=='string'||query.length>100)throw Error('关键词最多100字');
  const lock=c.profileId+':'+taskId;if(inFlight.has(lock))throw Error('榜单正在刷新，请稍候');inFlight.add(lock);
  try{
   const assets=await listAssets();c.check();
   const latest=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-hot-snapshot')&&a.tags.includes(kind)).sort((a,b)=>b.createdAt-a.createdAt).map(a=>JSON.parse(a.body!) as CreativeHotSnapshot).find(s=>s.source===source&&s.query===(source==='xiaohongshu-notes'?query.trim():''));
   if(latest&&Date.now()-latest.fetchedAt<60000&&latest.expiresAt>Date.now())return latest;
   let clientToken:string|undefined,wellbyteKey:string|undefined;
   if(source==='douyin-videos'){
    const credentials=getCreativeHotCredentials('douyin');if(!credentials?.clientKey)throw Error('此榜单需开通抖音热门视频榜权限；公开话题榜可直接使用');
    const key=createHash('sha256').update(JSON.stringify(credentials)).digest('hex');let token=tokenCache.get(key);
    if(!token||token.expiresAt<=Date.now()){token=await fetchDouyinClientToken(credentials.clientKey,credentials.secret);c.check();tokenCache.clear();tokenCache.set(key,token);}clientToken=token.token;
   }
   if(source==='xiaohongshu-notes'){wellbyteKey=getCreativeHotCredentials('wellbyte')?.secret;if(!wellbyteKey)throw Error('小红书作品榜尚无已验证的免授权公开接口；可配置数据服务，或继续使用明确标注的普通参考');}
   const snapshot=await fetchCreativeHotlist(source,{clientToken,wellbyteKey,query});c.check();snapshot.id=genId('hot');
   await addAsset({id:snapshot.id,taskId,kind:'real',type:'text',title:snapshot.sourceName,body:JSON.stringify(snapshot),profileId:c.profileId,tags:['creative-hot-snapshot',kind],createdAt:snapshot.fetchedAt});c.check();return snapshot;
  }finally{inFlight.delete(lock);}
 });
 secureHandle('creative:hotSelect',async(_e,taskId:string,kind:CreativeKind,snapshotId:string|null,itemId?:string)=>{
  const c=await context(taskId,kind);let evidence:CreativeHotEvidence|null=null;
  if(snapshotId!==null){
   const assets=await listAssets();c.check();const asset=assets.find(a=>a.id===snapshotId&&a.taskId===taskId&&a.tags?.includes('creative-hot-snapshot')&&a.tags.includes(kind));if(!asset)throw Error('榜单不属于当前任务');
   const {items,...snapshot}=JSON.parse(asset.body!) as CreativeHotSnapshot;const item=items.find(i=>i.id===itemId);
   if(!item||snapshot.platform!==c.task.channel||snapshot.expiresAt<=Date.now())throw Error('榜单条目无效或已过期，请刷新');
   if(item.kind!=='topic'&&item.kind!=='note'&&item.kind!==kind)throw Error('请选择与当前图片或视频任务相符的作品');
   evidence={snapshot,item};
  }
  await addAsset({id:genId('hot_choice'),taskId,kind:'real',type:'text',title:evidence?'用户确认的榜单依据':'用户取消榜单依据',body:JSON.stringify(evidence),profileId:c.profileId,tags:['creative-hot-selection',kind],createdAt:Date.now()});c.check();return evidence;
 });
}
