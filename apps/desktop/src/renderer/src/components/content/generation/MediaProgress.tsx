import { useEffect, useState } from 'react';
import type { MediaJob } from './useMediaJobs';
export default function MediaProgress({job}:{job:MediaJob}){
 const [now,setNow]=useState(Date.now());const page=job.pages.find(p=>p.state==='running');
 useEffect(()=>{if(!page)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[page?.index,page?.stageAt]);
 if(!page)return null;
 const seconds=Math.max(0,Math.floor((now-(page.stageAt??job.updatedAt))/1000));
 return <div role="status" className="space-y-1 text-xs text-muted-foreground"><p>第 {page.index+1} 项 · {page.stage??job.message??'等待模型服务返回'} · 本阶段 {seconds<60?`${seconds} 秒`:`${Math.floor(seconds/60)} 分 ${seconds%60} 秒`}</p>{seconds>=120&&<p>当前阶段较久，尚未收到新结果。可以离开页面；请勿重复提交。可暂停后续项，当前请求会先等待服务返回。</p>}</div>;
}
