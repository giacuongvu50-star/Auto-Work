import { currentProductionEntries, restoreProductionTask, useProductionActivity } from './ProductionActivity';
import type { PlanTask } from "@gravity/core";
import { CHANNEL_LABELS, TASK_STATUS_LABELS } from "@gravity/core";
import ChannelIcon from "@/components/layout/ChannelIcon";
import { ArrowRight } from "lucide-react";
import "./task-activity.css";

export function activityTasks(tasks: PlanTask[], lastId?: string): PlanTask[] {
  const active = tasks.filter(task => task.status !== 'published' && task.status !== 'skipped');
  const ordered = [active.find(task => task.id === lastId), ...['review','ready','generating','todo'].flatMap(status => active.filter(task => task.status === status))];
  return [...new Map(ordered.filter((task): task is PlanTask => !!task).map(task => [task.id,task])).values()].slice(0,3);
}

export default function TaskActivity({ tasks, onOpenTask }: {tasks: PlanTask[] | null; onOpenTask:(taskId:string)=>void}) {
  let lastId: string | undefined;
  try { const last = JSON.parse(localStorage.getItem('gravity:last-task') ?? 'null'); if(tasks?.some(task=>task.id===last?.taskId && task.planId===last?.planId)) lastId=last.taskId; } catch {}
  const {entries}=useProductionActivity();
  const active=currentProductionEntries(entries).filter(e=>e.tone!=='done');
  const priority=(tasks??[]).filter(task=>!['published','skipped'].includes(task.status)&&active.some(e=>e.taskId===task.id));
  const items=[...new Map([...priority,...activityTasks(tasks??[],lastId)].map(task=>[task.id,task])).values()].slice(0,3);
  return <section className="workbench-task-activity" aria-label="继续处理任务">
    <header><h2>继续处理任务</h2><p>从上次停下的地方继续</p></header>
    {tasks === null ? <p role="status">正在读取任务…</p> : items.length ? <div className="workbench-task-list">{items.map(task=>{
      const production=active.filter(e=>e.taskId===task.id).sort((a,b)=>Number(b.tone==='attention')-Number(a.tone==='attention'));
      return <button key={task.id} data-channel={task.channel} type="button" onClick={()=>{if(production[0])restoreProductionTask(production[0]);onOpenTask(task.id);}}>
      <ChannelIcon channel={task.channel} size={32} />
      <span className="workbench-task-copy"><strong>{task.topic}</strong><span className="workbench-task-meta"><small className="workbench-task-channel">{CHANNEL_LABELS[task.channel]}</small><small className="workbench-task-status">{TASK_STATUS_LABELS[task.status]}</small></span>{production.map(entry=><span className="workbench-task-production" data-tone={entry.tone} key={`${entry.kind}:${entry.id}`}>{entry.kind==='media'?'素材生成':'描述优化'} · {entry.status} · {entry.done}/{entry.total}</span>)}</span>
      <span className="workbench-task-action">{production.length?'查看制作任务':task.id===lastId?'继续上次任务':task.status==='review'?'检查文案':task.status==='ready'?'准备发布':task.status==='generating'?'查看进度':'开始创作'}<ArrowRight size={16}/></span>
    </button>;})}</div> : <p>当前没有待处理任务，可以在对话里规划下一件作品。</p>}
  </section>;
}
