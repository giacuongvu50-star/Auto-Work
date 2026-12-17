import {useEffect,useState} from 'react';
import type {ProductionServices} from '@gravity/core';
import {Button} from '@/components/ui/button';

export function useWanAvailability(enabled=true){
 const [value,setValue]=useState<ProductionServices['wan']|null>(null),[checking,setChecking]=useState(enabled),[attempt,setAttempt]=useState(0);
 useEffect(()=>{if(!enabled)return;let live=true;setChecking(true);
  const request=window.gravity.productionVideo?.services?.();
  if(!request){setChecking(false);return;}
  void request.then(v=>{if(live)setValue(v.wan);}).catch(()=>{if(live)setValue({available:false,reason:'暂时无法检查 Wan 服务，请重新检测或联系管理员。',checkedAt:Date.now()});}).finally(()=>{if(live)setChecking(false);});
  return()=>{live=false;};
 },[enabled,attempt]);
 return {available:!!value?.available&&!checking,checking,reason:checking?'正在检查 Wan 视频通道…':value?.reason??'Wan 视频通道尚未检查，请重新检测。',refresh:()=>setAttempt(v=>v+1)};
}
export function WanAvailabilityNotice({service}:{service:ReturnType<typeof useWanAvailability>}){
 if(service.available)return null;
 return <div role="status" className="video-service-notice"><p>{service.reason}</p><p>这里的检测不生成视频，也不消耗生成额度。通道恢复后再继续，已有描述会保留。</p><Button variant="outline" disabled={service.checking} onClick={service.refresh}>重新检测 Wan 通道</Button></div>;
}
