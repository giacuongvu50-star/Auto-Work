import { useEffect, useRef, useState } from 'react';
import { VIDEO_CREATION_LABELS, parseVideoScript, type VideoCreationType, type VideoScriptDraft } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { useWorkshopMemory } from '../../workspace/tasks/useWorkshopMemory';

export default function VideoScriptAssistant({taskId,variantId,type,duration,shotCount,currentDraft,disabled,onApply}: {
 taskId:string;variantId?:string;type:VideoCreationType;duration:number;shotCount?:number;currentDraft:string;disabled?:boolean;onApply:(draft:VideoScriptDraft)=>void;
}) {
 const key=`video-script-candidate:${taskId}:${variantId??'default'}:${type}:${duration}:${shotCount??1}`;
 const [saved,save]=useWorkshopMemory(key);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const scope=useRef(key);scope.current=key;
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>setError(''),[key]);
 let candidate:VideoScriptDraft|undefined;
 try{if(saved)candidate=parseVideoScript(saved,{type,shotCount});}catch{/* Invalid saved previews never replace the editor. */}
 async function generate(){
  if(disabled||busy||!taskId)return;
  const requested=key;setBusy(true);setError('');
  try{
   const result=await window.gravity.video.generateScript({taskId,variantId,type,duration,shotCount,currentDraft});
   if(scope.current!==requested||!mounted.current)return;
   if(variantId&&variantId!=='default'&&result.variantId!==variantId)throw Error('文案方案已变化，请重新生成');
   const checked=parseVideoScript(JSON.stringify(result.draft),{type,shotCount});
   save(JSON.stringify(checked));
  }catch(e){if(mounted.current&&scope.current===requested)setError(e instanceof Error?e.message:'脚本生成失败，原稿已保留');}
  finally{if(mounted.current)setBusy(false);}
 }
 return <section className="generation-script-assistant" aria-label={`${VIDEO_CREATION_LABELS[type]}脚本助手`}>
  <div className="flex flex-wrap items-center justify-between gap-2"><strong>{VIDEO_CREATION_LABELS[type]}专用脚本</strong><Button variant="outline" size="sm" disabled={disabled||busy||!taskId} onClick={()=>void generate()}>{busy?'正在编写脚本…':`生成${VIDEO_CREATION_LABELS[type]}脚本`}</Button></div>
  <p className="text-xs text-muted-foreground">按当前任务、方案和视频类型编写。先预览再使用，不会自动覆盖编辑内容；此步骤只生成文字。</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {candidate&&<div className="generation-script-preview"><details open><summary>新脚本预览 · 尚未应用</summary>{type==='story'?<><p className="whitespace-pre-wrap">统一设定：{candidate.continuity}</p>{candidate.scenes.map((text,i)=><p className="whitespace-pre-wrap" key={i}>镜头 {i+1} · {duration} 秒：{text}</p>)}</>:<p className="whitespace-pre-wrap">{candidate.script}</p>}</details><div className="flex gap-2"><Button size="sm" disabled={disabled||busy} onClick={()=>{onApply(candidate!);save('');}}>使用这版脚本</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>save('')}>保留原稿</Button></div></div>}
 </section>;
}
