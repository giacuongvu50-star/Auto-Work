import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkbenchGuide } from '@gravity/core';
export function useWorkbenchGuide(profileId:string|null,active:boolean,taskId?:string,variantId?:string){
 const [data,setData]=useState<{key:string;guide:WorkbenchGuide}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const generation=useRef(0),mounted=useRef(false);
 const key=JSON.stringify([profileId,taskId,variantId]);
 const refresh=useCallback(async()=>{
  if(!active)return;
  const revision=++generation.current;setLoading(true);setError('');
  try{
   const guide=await window.gravity.workbench.guide({taskId,variantId});
   if(!mounted.current||revision!==generation.current)return;
   if(guide.profileId!==profileId)throw new Error('工作空间正在切换，请稍后重试');
   setData({key,guide});
  }catch(e){if(mounted.current&&revision===generation.current){setData(null);setError(e instanceof Error?e.message:'下一步读取失败，请重试');}}
  finally{if(mounted.current&&revision===generation.current)setLoading(false);}
 },[key,active,profileId,taskId,variantId]);
 useEffect(()=>{
  mounted.current=true;if(!active)return()=>{mounted.current=false;generation.current++;};
  let timer:ReturnType<typeof setTimeout>|undefined;
  const schedule=()=>{if(timer)clearTimeout(timer);timer=setTimeout(()=>void refresh(),200);};
  void refresh();
  const offChat=window.gravity.chat.onEvent(e=>{if(e.type==='state-changed'||e.type==='done')schedule();});
  const offPlan=window.gravity.plan?.onEvent?.(schedule);
  const offCreative=window.gravity.creative?.onChanged?.(schedule);
  const offPublish=window.gravity.publish?.subscribe?.(schedule);
  const offMedia=window.gravity.mediaJobs?.onChanged?.(schedule);
  window.addEventListener('focus',schedule);
  window.addEventListener('gravity:production-progress',schedule);
  return()=>{mounted.current=false;generation.current++;if(timer)clearTimeout(timer);offChat?.();offPlan?.();offMedia?.();offPublish?.();offCreative?.();window.removeEventListener('focus',schedule);window.removeEventListener('gravity:production-progress',schedule);};
 },[refresh,active]);
 return {guide:data?.key===key?data.guide:null,error,loading,refresh};
}
