import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,randomUUID} from 'node:crypto';
import {getSetting,setSetting} from '../../storage';
import {apiBaseUrl} from '../../apiClient';
import {platformMediaRequest,PLATFORM_MINIMAX} from '../providers/minimaxTransport';
import type {MediaJob} from './mediaQueue';
export type VideoBillingUnit={key:string;phase:'trial'|'final'|'standalone'};
export const videoBillingScope=new AsyncLocalStorage<VideoBillingUnit & {requestKey?:string}>();
/** 新生成版本独立计量；恢复原任务继续使用已持久化的标识。 */
export function nextVideoRound():string{
 return randomUUID();
}
export function videoUnit(job:MediaJob,index?:number):VideoBillingUnit{
 const phase=job.scope==='story'?(index!==undefined&&index===job.sampleIndex?'trial':'final'):'standalone';
 return {key:`${job.billingRoundId??job.id}:${phase}${phase==='standalone'?':'+index:''}`,phase};
}
function ledgerKey(){return 'video_success_units:'+createHash('sha256').update(JSON.stringify([apiBaseUrl(),getSetting('auth_email')])).digest('hex');}
type Entry={unit:VideoBillingUnit;model:string;day:string;taskIds:string[];pending:boolean;localOnly?:boolean};
function read():Record<string,Entry>{const raw=getSetting(ledgerKey());if(!raw)return {};try{return JSON.parse(raw);}catch{throw Error('视频成功记录无法读取，请保留记录后重试');}}
export const videoDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function hasVideoSuccess(unit:VideoBillingUnit){return !!read()[unit.key];}
export function videoSuccessesToday(){return Object.values(read()).filter(e=>e.day===videoDay()).length;}
/** 单次写入同时保存成功记录和待同步凭证；确认响应丢失只重发凭证。 */
export async function recordVideoSuccess(key:string|null,unit:VideoBillingUnit,model:string,taskIds:string[]){
 const ledger=read();if(!ledger[unit.key]){ledger[unit.key]={unit,model,day:videoDay(),taskIds,localOnly:key!==PLATFORM_MINIMAX,pending:key===PLATFORM_MINIMAX};setSetting(ledgerKey(),JSON.stringify(ledger));}
 if(key===PLATFORM_MINIMAX)await flushVideoSuccesses().catch(()=>{});
}
export async function flushVideoSuccesses(){
 const scope=ledgerKey();
 for(const entry of Object.values(read()).filter(e=>e.pending)){
  await platformMediaRequest({action:'delivered',unit:entry.unit,taskIds:entry.taskIds});
  if(ledgerKey()!==scope)throw Error('登录状态已改变');
  const ledger=read();if(ledger[entry.unit.key]){ledger[entry.unit.key].pending=false;setSetting(scope,JSON.stringify(ledger));}
 }
}
export async function platformVideoUsage(){
 await flushVideoSuccesses();
 const response=await platformMediaRequest(undefined,'GET','?usage=video');
 const usage=await response.json() as {dailyQuota:number;usedToday:number;pending:number;planId:string;serviceNotice?:string};
 const local=Object.values(read()).filter(e=>e.day===videoDay()&&Boolean(e.localOnly)).length;
 return {...usage,usedToday:usage.usedToday+local};
}
