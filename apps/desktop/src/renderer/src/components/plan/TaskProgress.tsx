import { useEffect, useState } from 'react';
import type { ContentVariant, PlanTask, PublishJob, PublishRecord } from '@gravity/core';
import { publishDisplayState } from '@gravity/core';
import { mediaJobBusy, useMediaJobs } from '../content/generation/useMediaJobs';
import { useWorkshopMemory } from '../content/workspace/tasks/useWorkshopMemory';
export default function TaskProgress({task,variant,records,onContinue}:{task:PlanTask;variant?:ContentVariant;records:PublishRecord[];onContinue:(stage:string)=>void}) {
 const {jobs}=useMediaJobs();
 const [publishJobs,setPublishJobs]=useState<PublishJob[]>([]);
 const [saved]=useWorkshopMemory(`publish-draft:${task.id}:${variant?.id??''}`);
 useEffect(()=>{
  let disposed=false;
  const refresh=async()=>{try{const next=await window.gravity.publish.listJobs?.();if(!disposed)setPublishJobs(next??[]);}catch{/* Never infer published from a failed read. */}};
  void refresh();const timer=setInterval(()=>void refresh(),3000);return()=>{disposed=true;clearInterval(timer);};
 },[task.id]);
 const media=[...jobs].reverse().find(job=>job.taskId===task.id&&job.variantId===variant?.id);
 const publication=[...publishJobs].sort((a,b)=>b.createdAt-a.createdAt).find(job=>job.taskId===task.id&&!job.payload.extension?.deletionRetired&&(!job.publishRecordId||!records.some(r=>r.id===job.publishRecordId&&r.deletedAt)));
 let selected=0;try{const draft=JSON.parse(saved);selected=draft.mediaKind==='video'?(draft.videoPath?1:0):(draft.paths?.length??0);}catch{}
 let label='先完成文案',action='继续文案',stage='copy';
 if(task.status==='generating'){label='文案正在生成';action='查看文案';}
 else if(variant){
  if(task.status==='ready'){label='文案已审核，等待发布';action='核对发布信息';stage='publish';}
  else {label=task.status==='review'?'文案待审核':'文案已保存';action='继续制作素材';stage='media';}
 }
 if(media){const done=media.pages.filter(p=>p.state==='succeeded').length;label=mediaJobBusy(media)?`素材制作中 · ${done}/${media.pages.length} 项已保存`:media.state==='succeeded'?`素材已生成 · ${done} 项，待核对`:`素材待处理 · ${done}/${media.pages.length} 项已保存`;action=media.state==='succeeded'?'选择素材并准备发布':'查看制作进度';stage=media.state==='succeeded'?'publish':'media';}
 if(selected&&(!media||['succeeded','cancelled'].includes(media.state))){label=`已选 ${selected} 项素材 · 发布信息待核对`;action='核对发布信息';stage='publish';}
 if(publication){const status=publishDisplayState(publication);const labels:Record<string,string>={queued:'发布已排队',preparing:'正在准备发布',uploading:'正在上传',submitting:'正在提交',platform_reviewing:'已提交，平台审核中',published:'已发布',needs_action:'发布需要人工处理',failed:'发布失败，需检查'};label=labels[status]??'发布状态待核对';action='查看发布状态';stage='publish';}
 if(records.some(record=>!record.deletedAt)){label='作品已发布 · 数据待读取';action='查看发布记录';stage='publish';}
 if(task.status==='skipped'){label='任务已跳过';action='查看任务';stage='copy';}
 return <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm" aria-label="任务进度"><span role="status">{label}</span><button type="button" className="text-primary hover:underline" onClick={()=>onContinue(stage)}>{action}</button></div>;
}
