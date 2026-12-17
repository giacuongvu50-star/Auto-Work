import type { MediaJob } from '../../../../main/media/usage/mediaQueue';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePromptJobs } from '../content/generation/usePromptJobs';
import { mediaJobBusy, useMediaJobs } from '../content/generation/useMediaJobs';

export type ProductionEntry = { id:string; taskId:string; variantId:string; kind:'media'|'prompt'|'creative'; creativeKind?:'image'|'video'; busy:boolean; done:number; total:number; status:string; tone:'working'|'attention'|'done'; at:number };
const ProductionContext = createContext<{entries:ProductionEntry[];error:boolean}>({entries:[],error:false});
export function ProductionActivityProvider({children}:{children:ReactNode}) {
 const media=useMediaJobs(), prompts=usePromptJobs();
 const [,setAcknowledged]=useState(0);
 useEffect(()=>{const changed=()=>setAcknowledged(v=>v+1);window.addEventListener('gravity:creative-ack',changed);return()=>window.removeEventListener('gravity:creative-ack',changed);},[]);
 const [creative,setCreative]=useState<MediaJob[]>([]),[creativeError,setCreativeError]=useState(false);
 useEffect(()=>{let live=true;const update=async()=>{if(!window.gravity.creative?.allJobs)return;try{const jobs=await window.gravity.creative.allJobs();if(live){setCreative(jobs);setCreativeError(false);}}catch{if(live)setCreativeError(true);}};void update();const timer=setInterval(()=>void update(),2000);return()=>{live=false;clearInterval(timer);};},[]);
 const entries:ProductionEntry[]=[];
 for(const job of creative){
  if(job.state==='cancelled')continue;
  const busy=mediaJobBusy(job),done=job.state==='succeeded';
  let acknowledged=false;try{acknowledged=localStorage.getItem('gravity:creative-ack:'+job.id)==='1';}catch{}
  entries.push({id:job.id,taskId:job.taskId,variantId:job.variantId,kind:'creative',creativeKind:job.pages[0]?.input.kind as 'image'|'video',busy,done:done?1:0,total:1,status:busy?(job.pages[0]?.input.action==='prepare'?'准备方案中':'制作中'):done?(job.pages[0]?.input.action==='prepare'?'方案待确认':'成品待查看'):'需要处理',tone:busy?'working':done&&acknowledged?'done':'attention',at:job.createdAt});
 }

 for(const job of media.jobs){
  if(job.state==='cancelled')continue;
  const busy=mediaJobBusy(job);
  const sample=job.sampleIndex!==undefined&&!job.sampleApproved&&job.pages.some(p=>p.index===job.sampleIndex&&p.state==='succeeded');
  const done=job.state==='succeeded'&&!sample;
  entries.push({id:job.id,taskId:job.taskId,variantId:job.variantId,kind:'media',busy,done:job.pages.filter(p=>p.state==='succeeded'&&!p.excluded).length,total:job.pages.filter(p=>!p.excluded).length,status:busy?'制作中':sample?'试样待确认':done?'已完成':'需要处理',tone:busy?'working':done?'done':'attention',at:job.createdAt??0});
 }
 for(const job of prompts.jobs){
  if(job.state==='cancelled')continue;
  const busy=['queued','running'].includes(job.state);
  entries.push({id:job.id,taskId:job.taskId,variantId:job.variantId,kind:'prompt',busy,done:job.pages.filter(p=>p.state==='succeeded').length,total:job.pages.length,status:busy?'优化中':job.state==='succeeded'?'已完成':'有未完成项',tone:busy?'working':job.state==='succeeded'?'done':'attention',at:job.createdAt??0});
 }
 entries.sort((a,b)=>b.at-a.at);
 return <ProductionContext.Provider value={{entries,error:!!(media.error||prompts.error||creativeError)}}>{children}</ProductionContext.Provider>;
}
export const useProductionActivity=()=>useContext(ProductionContext);
/** 每种制作类型保留最新记录，仍在运行的旧任务不能被隐藏。 */
export function currentProductionEntries(entries:ProductionEntry[]) {
 return entries.filter((entry,index)=>entry.busy||entries.findIndex(other=>other.taskId===entry.taskId&&other.kind===entry.kind)===index);
}
export function restoreProductionTask(entry:ProductionEntry) {
 if(entry.kind==='creative'&&entry.done){try{localStorage.setItem('gravity:creative-ack:'+entry.id,'1');window.dispatchEvent(new Event('gravity:creative-ack'));}catch{}}
 try { for(const [key,value] of entry.kind==='creative'&&entry.creativeKind?[[`task:${entry.creativeKind}`,entry.taskId],['mode',entry.creativeKind]]:[[ `task-variant:${entry.taskId}`,entry.variantId],[`task-stage:${entry.taskId}`,'media']]) {
  const name='gravity:workshop:'+key;localStorage.setItem(name,value);
  window.dispatchEvent(new CustomEvent('gravity:workshop-memory-changed',{detail:name}));
 }} catch { /* 存储不可用时仍允许返回任务。 */ }
}
