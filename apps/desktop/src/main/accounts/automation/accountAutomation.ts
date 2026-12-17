import { createHash } from 'node:crypto';
import type { AccountCoachSource, MediaAccount, PublishRecord } from '@gravity/core';
import { addAsset,getActiveProfile,getLatestStrategy,listAssets,listMediaAccounts,listPublishOverview } from '../../repo';
import { runAccountCoach } from '../coaching/accountCoach';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import { assertSessionWork,runSessionWork } from '../../sessionWork';
import { emitToRenderer } from '../../events';
import { readCommentsViaExtension } from '../../collection/commentCollector';
import { automationKey,readAutomationSaved,writeAutomationSaved,markAutomationRunning,clearAutomationRunning } from './accountAutomationState';
import type { CommentReadResult } from '../../../../../../packages/core/src/collection/comments/comment-collection';
const HALF_HOUR=30*60_000,TWO_HOURS=4*HALF_HOUR;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,40);
let timer:ReturnType<typeof setInterval>|undefined,busy=false,stopped=false,queued=false;
const changed=()=>emitToRenderer('account-coach:changed',{});
const errorText=(e:unknown)=>e instanceof Error?e.message.slice(0,500):'自动更新暂未完成，稍后重试';
export function matchingCommentAccount(record:PublishRecord,accounts:MediaAccount[],profileId:string){
 const candidates=accounts.filter(a=>a.profileId===profileId&&a.channel===record.channel&&(!record.accountId||a.id===record.accountId));
 if(candidates.length!==1||candidates[0].autoDisabled)throw Error('请在账号与渠道确认作品所属账号，并恢复该账号');return {...candidates[0]};
}
export async function controlAccountAutomation(profileId:string,command:'refresh'|'pause'|'resume'){
 if(!['refresh','pause','resume'].includes(command))throw Error('自动更新操作无效');
 const before=chatMemoryContext(),profile=await getActiveProfile();assertSessionWork();
 if(before!==chatMemoryContext()||profile?.id!==profileId||profile.kind!=='personal')throw Error('请返回当前起号空间');
 const s=readAutomationSaved();s.revision++;
 if(command==='pause'){s.enabled=false;for(const lane of [s.topics,s.comments])if(lane.message.startsWith('正在'))lane.message='已暂停更新，已保存的结果会保留';}
 else {s.enabled=true;s.topics={...s.topics,nextAt:0,blocked:false};s.comments={...s.comments,nextAt:0,blocked:false};s.records={};}
 writeAutomationSaved(s);changed();
 if(command!=='pause'){if(busy)queued=true;else void tickAccountAutomation();}
}
export async function tickAccountAutomation(){
 if(busy||stopped)return;busy=true;
 let key:string|undefined;
 try{await runSessionWork(async()=>{
  const started=chatMemoryContext(),profile=await getActiveProfile();
  assertSessionWork();if(started!==chatMemoryContext()||profile?.kind!=='personal')return;
  const state=readAutomationSaved();if(!state.enabled)return;
  key=automationKey();
  const check=()=>{assertSessionWork();if(stopped||started!==chatMemoryContext()||readAutomationSaved().revision!==state.revision)throw Error('自动更新已暂停或工作空间已变化');};
  try {
  const now=Date.now();
  const strategy=await getLatestStrategy(profile.id);check();
  const assets=(await listAssets()).filter(a=>a.profileId===profile.id&&!a.deletedAt);check();
  const guidance=assets.filter(a=>a.tags.includes('creative-guidance')).sort((a,b)=>b.createdAt-a.createdAt).flatMap(a=>{try{const g=JSON.parse(a.body??'{}');return g.purpose==='account'?[g]:[];}catch{return [];}})[0];
  const experience=profile.setupStatus==='pending'?'':(typeof guidance?.background==='string'?guidance.background:profile.background).trim().slice(0,1000);
  const resources=(typeof guidance?.resources==='string'?guidance.resources:profile.resources).slice(0,1000);
  const audience=typeof guidance?.audience==='string'?guidance.audience.slice(0,1000):undefined;
  const platform=guidance&&['xiaohongshu','douyin'].includes(guidance.platform)?guidance.platform:strategy?.channelPriority.find(c=>c==='xiaohongshu'||c==='douyin')??'xiaohongshu';
  const topicKey=hash([experience,resources,audience,platform,strategy?.id]);
  const topicDue=topicKey!==state.topicKey||!state.topics.blocked&&(state.topics.nextAt??0)<=now;
  const records=(await listPublishOverview()).filter(v=>!v.record.deletedAt&&(!v.record.profileId||v.record.profileId===profile.id)&&(!v.task?.profileId||v.task.profileId===profile.id)).map(v=>({...v.record})).sort((a,b)=>b.publishedAt-a.publishedAt).slice(0,20);check();
  const accounts=(await listMediaAccounts()).filter(a=>a.profileId===profile.id).map(a=>({...a}));check();
  const commentKey=hash([records.map(r=>[r.id,r.url,r.accountId]),accounts.map(a=>[a.id,a.channel,a.profileUrl,a.autoDisabled]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);
  const commentDue=commentKey!==state.commentKey||!state.comments.blocked&&(state.comments.nextAt??0)<=now;
  if(!topicDue&&!commentDue)return;
  markAutomationRunning(true);changed();
  const save=()=>{check();writeAutomationSaved(state);changed();};
  if(topicDue){
   state.topicKey=topicKey;
   if(!experience)state.topics={message:'先从一件亲自做过的事开始，确认方向后会自动准备选题',recovery:'direction',blocked:true};
   else try{
    state.topics={message:'正在结合你的经历和当前话题准备选题…'};save();
    await runAccountCoach({profileId:profile.id,action:'topics',experience,resources,audience,platform,minutes:15},undefined,check);check();
    state.topics={message:'选题已准备好，可直接选择一条开始',checkedAt:Date.now(),nextAt:Date.now()+TWO_HOURS};
   }catch(e){check();state.topics={message:errorText(e),nextAt:Date.now()+HALF_HOUR,recovery:/配置|模型|服务|登录/.test(errorText(e))?'settings':undefined};}
   save();
  }
  if(commentDue){
   state.commentKey=commentKey;
   const supported=records.filter(r=>['xiaohongshu','douyin','zhihu','bilibili'].includes(r.channel));
   const sources:AccountCoachSource[]=[];let readCount=0,partial=false,failure:string|undefined;
   state.comments={message:supported.length?'正在读取本人作品的评论…':records.length?'当前平台尚未接入自动评论读取；目前支持小红书、抖音、知乎、B站':accounts.length?'作品发布后，会自动读取评论':'连接账号后，自动读取本人作品的评论',nextAt:now+HALF_HOUR,recovery:!accounts.length?'accounts':undefined};save();
   // Oldest read first; a cycle reads at most five of the latest twenty works.
   supported.sort((a,b)=>(state.records[a.id]?.nextAt??0)-(state.records[b.id]?.nextAt??0));
   for(const record of supported){
    check();let account:MediaAccount;
    try{account=matchingCommentAccount(record,accounts,profile.id);}catch(e){failure=errorText(e);continue;}
    const old=state.records[record.id];
    let snapshot:CommentReadResult|undefined;
    if(old?.accountId===account.id&&old.profileUrl===account.profileUrl&&old.url===record.url&&old.assetId){try{snapshot=JSON.parse(assets.find(a=>a.id===old.assetId)?.body??'{}').snapshot;}catch{}}
    if(readCount<5&&(!old||old.nextAt<=now||old.accountId!==account.id||old.profileUrl!==account.profileUrl||old.url!==record.url)){
     readCount++;
     try{
      const scopeCheck=async()=>{check();const current=(await listMediaAccounts()).find(a=>a.id===account.id);check();const rows=await listPublishOverview();check();const latest=rows.find(v=>v.record.id===record.id)?.record;if(!current||current.profileId!==profile.id||current.profileUrl!==account.profileUrl||current.channel!==account.channel||current.autoDisabled||!latest||latest.deletedAt||latest.url!==record.url||latest.accountId!==record.accountId||latest.profileId&&latest.profileId!==profile.id)throw Error('账号或作品归属已变化，请在账号与渠道重新确认');};
      const next=await readCommentsViaExtension({profileId:profile.id,record,account,check:scopeCheck});check();snapshot=next;
      const id='comment_batch_'+hash([profile.id,account.id,record.id,record.url,next.items]);
      await addAsset({id,profileId:profile.id,kind:'real',type:'text',title:`读者评论 · ${record.title||'已发布作品'}`,body:JSON.stringify({recordId:record.id,accountId:account.id,url:record.url,snapshot:next}),tags:['account-comment-batch'],createdAt:next.capturedAt});check();
      state.records[record.id]={nextAt:Date.now()+HALF_HOUR,assetId:id,accountId:account.id,profileUrl:account.profileUrl,url:record.url};save();
     }catch(e){check();failure=errorText(e);break;}
    }
    if(snapshot){partial ||= !snapshot.complete||snapshot.items.length>12;for(const item of snapshot.items.slice(0,12))sources.push({id:'comment_'+hash([record.id,item.id]),title:`${record.title||'本人作品'} · ${item.author||'读者'}`,text:item.text,url:record.url,capturedAt:snapshot.capturedAt,kind:'comment',origin:'platform'});}
   }
   let chars=0;const selected=sources.sort((a,b)=>a.id.localeCompare(b.id)).filter(s=>{if(chars+s.text.length>12000)return false;chars+=s.text.length;return true;}).slice(0,60);
   partial ||= selected.length<sources.length;
   if(selected.length)try{await runAccountCoach({profileId:profile.id,action:'needs',comments:'自动读取本人作品评论'},selected,check);check();}catch(e){check();failure=failure??errorText(e);}
   check();
   if(failure)state.comments={message:failure,nextAt:Date.now()+HALF_HOUR,blocked:/验证|尚未登录|账号|插件|配对|连接码/.test(failure),recovery:/账号|归属/.test(failure)?'accounts':/验证|尚未登录/.test(failure)?'browser':'settings'};
   else if(supported.length)state.comments={message:sources.length?`已整理 ${selected.length} 条读者原话${partial?'（已加载部分）':''}，可查看下一条建议`:readCount?'已读取作品，目前未发现评论':'本轮没有需要更新的评论',checkedAt:Date.now(),nextAt:Date.now()+HALF_HOUR};
   // Keep only current records so deleted works cannot leak into future analysis.
   state.records=Object.fromEntries(Object.entries(state.records).filter(([id])=>supported.some(r=>r.id===id)));save();
  }
  } catch(e) {check();const message=errorText(e);state.topics={...state.topics,message,nextAt:Date.now()+HALF_HOUR,recovery:'settings'};state.comments={...state.comments,message,nextAt:Date.now()+HALF_HOUR,recovery:'settings'};writeAutomationSaved(state);changed();}
 });}catch(e){/* A changed session must not write status into its replacement. */console.warn('[account-auto]',errorText(e));}
 finally{if(key)clearAutomationRunning(key);busy=false;changed();if(queued){queued=false;void tickAccountAutomation();}}
}
export function startAccountAutomation(){if(timer)return;stopped=false;timer=setInterval(()=>void tickAccountAutomation(),60_000);timer.unref?.();void tickAccountAutomation();}
export function stopAccountAutomation(){stopped=true;clearInterval(timer);timer=undefined;}
