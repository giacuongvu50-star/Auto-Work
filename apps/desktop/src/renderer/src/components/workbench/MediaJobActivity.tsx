import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, CheckCircle2, ChevronDown, Clock3, Image, ListTodo, ScanText, CircleAlert } from 'lucide-react';
import { CHANNEL_LABELS, type PlanTask } from '@gravity/core';
import { currentProductionEntries, restoreProductionTask, useProductionActivity, type ProductionEntry } from './ProductionActivity';
import './media-job-activity.css';

type Entry = ProductionEntry;
export default function MediaJobActivity({tasks,onOpenTask,page}:{tasks:PlanTask[];onOpenTask:(id:string,creativeKind?:'image'|'video')=>void;page?:string}) {
 const {entries,error}=useProductionActivity();
 const [expanded,setExpanded]=useState(false);
 const root=useRef<HTMLDivElement>(null), trigger=useRef<HTMLButtonElement>(null);
 const panelId=useId();
 useEffect(()=>setExpanded(false),[page]);
 useEffect(()=>{
  if(!expanded)return;
  function outside(event:PointerEvent){if(event.target instanceof Node&&!root.current?.contains(event.target))setExpanded(false);}
  function escape(event:KeyboardEvent){if(event.key==='Escape'){setExpanded(false);trigger.current?.focus();}}
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
 },[expanded]);
 const scoped=entries.filter(e=>tasks.some(task=>task.id===e.taskId));
 const current=currentProductionEntries(scoped);
 const active=current.filter(e=>e.tone!=='done');
 const history=scoped.filter(e=>!active.includes(e));
 const groups=tasks.map(task=>({task,items:active.filter(e=>e.taskId===task.id)})).filter(g=>g.items.length);
 function open(entry:Entry){restoreProductionTask(entry);setExpanded(false);if(entry.creativeKind)onOpenTask(entry.taskId,entry.creativeKind);else onOpenTask(entry.taskId);}
 function row(entry:Entry,task:PlanTask){
  const Icon=entry.kind==='media'?Image:ScanText;
  const StatusIcon=entry.tone==='working'?Clock3:entry.tone==='done'?CheckCircle2:CircleAlert;
  return <button type="button" key={`${entry.kind}:${entry.id}`} className="gravity-production-row" aria-label={`${task.topic} · ${entry.kind==='creative'?'创作助手':entry.kind==='media'?'素材生成':'描述优化'} · ${entry.status} · 返回任务`} onClick={()=>open(entry)}>
   <span className="gravity-production-kind" data-kind={entry.kind}><Icon size={16} aria-hidden="true"/>{entry.kind==='creative'?'创作助手':entry.kind==='media'?'素材生成':'描述优化'}</span>
   <span className="gravity-production-status" data-tone={entry.tone}><StatusIcon size={13} aria-hidden="true"/>{entry.status}</span>
   <span className="gravity-production-count"><strong>{entry.done}</strong><span> / {entry.total} {entry.kind==='prompt'?'项已优化':'项已保存'}</span></span>
   <span className="gravity-production-link">返回任务<ArrowUpRight size={15} aria-hidden="true"/></span>
  </button>;
 }
 const working=active.filter(e=>e.busy).length;
 const attention=active.filter(e=>e.tone==='attention').length;
 return <div className="gravity-production-control" ref={root}>
  <button type="button" className="gravity-production-trigger" ref={trigger} aria-expanded={expanded} aria-controls={panelId} onClick={()=>setExpanded(value=>!value)}>
   <ListTodo size={16} aria-hidden="true"/><span>后台制作</span>
   <span className="gravity-production-summary">{error?'进度读取异常':working||attention?`${working?`制作中 ${working}`:''}${working&&attention?' · ':''}${attention?`待处理 ${attention}`:''}`:'暂无进行中任务'}</span>
   <ChevronDown size={14} aria-hidden="true"/>
  </button>
  {expanded&&<aside id={panelId} aria-label="后台制作任务" className="gravity-job-activity">
   <header className="gravity-production-heading"><div><h2>后台制作</h2></div><p>离开页面后继续处理</p></header>
   {error&&<p role="alert" className="gravity-production-error">部分后台进度暂时无法读取，请稍后返回任务核对。</p>}
   {groups.map(({task,items})=><section key={task.id} className="gravity-production-task" aria-label={task.topic}>
    <div className="gravity-production-title"><h3>{task.topic||'未命名任务'}</h3><span>{CHANNEL_LABELS[task.channel]}</span></div>
    <div className="gravity-production-runs">{items.map(e=>row(e,task))}</div>
   </section>)}
   {!active.length&&<p className="gravity-production-empty">当前没有正在制作或需要处理的任务。</p>}
   {!!history.length&&<details className="gravity-production-history"><summary><ChevronDown size={14} aria-hidden="true"/>历史记录（{history.length}）</summary>
    {history.map(entry=>{const task=tasks.find(t=>t.id===entry.taskId)!;return <section key={`${entry.kind}:${entry.id}`} className="gravity-production-task"><div className="gravity-production-title"><h3>{task.topic}</h3></div>{row(entry,task)}</section>;})}
   </details>}
  </aside>}
 </div>;
}
