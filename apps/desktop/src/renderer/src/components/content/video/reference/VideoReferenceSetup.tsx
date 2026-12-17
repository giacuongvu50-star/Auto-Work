import { useState } from 'react';
import type { Asset, VideoEffectSelection } from '@gravity/core';
import { Button } from '@/components/ui/button';
import {ReferenceRegionPicker} from './ReferenceRegionPicker';
import { effectLabels } from '../studio/VideoEffectControls';

export function VideoReferenceSetup({ taskId, reference, selection, disabled, onChange }: {
  taskId:string; reference:Asset; selection?:VideoEffectSelection; disabled:boolean;
  onChange:(selection:VideoEffectSelection)=>void;
}) {
  const [position,setPosition]=useState({time:0,duration:0});
  const start=Math.max(0,Math.min(position.time,position.duration-2)),end=Math.min(position.duration,start+6);
  return <details className="guided-video-reference-settings">
    <summary>已选参考：{reference.title}{selection ? ` · ${selection.start.toFixed(1)}–${selection.end.toFixed(1)} 秒` : ' · 正在读取时长'} · 调整</summary>
    <ReferenceRegionPicker taskId={taskId} assetId={reference.id} region={selection?.region} disabled={disabled||!selection} onChange={region=>selection&&onChange({...selection,region})} onPosition={(time,duration)=>{
      setPosition({time,duration});
      if(!selection&&Number.isFinite(duration)&&duration>=2)onChange({start:0,end:Math.min(duration,6),focus:'look'});
    }}/>
    <p>默认先用开头最多 6 秒试片。需要换片段时，拖动视频后选择起点。</p>
    <Button variant="outline" disabled={disabled||!Number.isFinite(position.duration)||position.duration<2} onClick={()=>onChange({...selection,start,end,focus:selection?.focus??'look'})}>从当前位置取片段</Button>
    <label htmlFor="guided-reference-focus">优先借鉴</label>
    <select id="guided-reference-focus" value={selection?.focus??'look'} disabled={disabled||!selection} onChange={e=>selection&&onChange({...selection,focus:e.target.value as VideoEffectSelection['focus']})}>
      {Object.entries(effectLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select>
    {position.duration>0&&position.duration<2&&<p role="alert">这条视频不足 2 秒，请更换参考。</p>}
  </details>;
}
