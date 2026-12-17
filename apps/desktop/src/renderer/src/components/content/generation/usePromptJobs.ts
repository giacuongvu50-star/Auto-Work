import { useEffect, useState, useCallback, useRef } from 'react';
import type { PromptJob } from '../../../../../main/media/usage/promptQueue';
export function usePromptJobs(){
 const [jobs,setJobs]=useState<PromptJob[]>([]),[error,setError]=useState('');const mounted=useRef(false),version=useRef(0);
 const refresh=useCallback(async()=>{if(!window.gravity?.promptJobs)return;const n=++version.current;try{const rows=await window.gravity?.promptJobs.list();if(mounted.current&&n===version.current){setJobs(rows);setError('');}}catch(e){if(mounted.current&&n===version.current)setError(e instanceof Error?e.message:'无法读取优化进度');}},[]);
 useEffect(()=>{mounted.current=true;void refresh();const off=window.gravity?.promptJobs?.onChanged(()=>void refresh());const timer=setInterval(()=>void refresh(),3000);return()=>{mounted.current=false;version.current++;off?.();clearInterval(timer);};},[refresh]);
 return {jobs,error,refresh};
}
