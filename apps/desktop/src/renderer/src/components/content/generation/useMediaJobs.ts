import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaJob } from '../../../../../main/media/usage/mediaQueue';
export type { MediaJob };
export function useMediaJobs() {
 const [jobs,setJobs]=useState<MediaJob[]>([]), [error,setError]=useState('');
 const mounted=useRef(false), revision=useRef(0);
 const refresh=useCallback(async()=>{
  if(!window.gravity?.mediaJobs)return;
  const current=++revision.current;
  try { const next=await window.gravity?.mediaJobs.list();if(mounted.current&&current===revision.current){setJobs(next);setError('');} }
  catch(e){if(mounted.current&&current===revision.current)setError(e instanceof Error?e.message:'无法读取后台生成进度');}
 },[]);
 useEffect(()=>{mounted.current=true;void refresh();const off=window.gravity?.mediaJobs?.onChanged(()=>void refresh());const timer=setInterval(()=>void refresh(),3000);return()=>{mounted.current=false;revision.current++;off?.();clearInterval(timer);};},[refresh]);
 return {jobs,error,refresh};
}
export function mediaJobBusy(job?:MediaJob) { return !!job && (['queued','running'].includes(job.state)||job.pages.some(page=>page.state==='running')); }
