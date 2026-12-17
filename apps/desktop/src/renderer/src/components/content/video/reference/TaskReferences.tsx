import {isIndependentCreation} from '@gravity/core';
import CreativeWorksPanel from '../../assets/CreativeWorksPanel';
import type {CreativeGuidance} from '@gravity/core';
import ReferenceReplicaPanel from './ReferenceReplicaPanel';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { playbackReference, type Asset, type PlanTask } from '@gravity/core';
import { Images, Video, Search, Link2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/fileUrl';
import OpenInPlayer from '../../generation/OpenInPlayer';
import { referenceError } from '@/lib/referenceError';

export interface TaskReferencesHandle {saveIntent:()=>Promise<void>;getIntent:()=>string;openReplica:()=>Promise<void>}
interface TaskReferencesProps {task:PlanTask;disabled?:boolean;onIntentChange?:(text:string)=>void;onDirtyChange?:(dirty:boolean)=>void;onStartVideo?:()=>void}
export default forwardRef<TaskReferencesHandle,TaskReferencesProps>(function TaskReferences(props,ref) {
  return ['todo','review'].includes(props.task.status) ? <ReferenceInputs ref={ref} key={`${props.task.id}:${props.task.format}`} {...props}/> : null;
});
const ReferenceInputs=forwardRef<TaskReferencesHandle,TaskReferencesProps>(function ReferenceInputs({task,disabled=false,onIntentChange,onDirtyChange,onStartVideo},ref) {
  const kind=task.format==='video_script'?'video':'image',noun=kind==='video'?'视频':'图片';
  const [references,setReferences]=useState<Asset[]>([]),[url,setUrl]=useState(''),[linkOpen,setLinkOpen]=useState(false);
  const [workGuide,setWorkGuide]=useState<CreativeGuidance>();
  const [guideSaved,setGuideSaved]=useState(false);
  const [replicaOpen,setReplicaOpen]=useState(false);
  const replicaSection=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(replicaOpen)replicaSection.current?.scrollIntoView?.({behavior:'smooth',block:'start'});},[replicaOpen]);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [intent,setIntent]=useState(''),[savedIntent,setSavedIntent]=useState('');
  useEffect(()=>{onIntentChange?.(intent);},[intent,onIntentChange]);
  useEffect(()=>{onDirtyChange?.(intent.trim()!==savedIntent.trim());},[intent,savedIntent,onDirtyChange]);
  const edited=useRef(false),savingIntent=useRef<Promise<void>|null>(null);
  const alive=useRef(true),lock=useRef(false),retry=useRef<(()=>Promise<unknown>)|null>(null);
  const load=useCallback(async()=>{
    const api=window.gravity.creative;
    if(!api?.state) {if(alive.current)setLoading(false);return;}
    const state=await api.state(task.id,kind);
    if(alive.current && kind==='video' && state.workspace?.kind==='product'){
      const w=state.workspace;
      setGuideSaved(!!state.guidance);
      setWorkGuide(state.guidance??{purpose:'product',platform:task.channel,background:w.name,audience:w.audience??'',goal:(task.angle||task.topic).slice(0,1500),resources:'产品档案与本任务已保存的素材',presence:'voice',direction:'demonstrate',effect:'steps',preferences:''});
    }
    const adopted=new Set(state.drafts.map(d=>d.referenceId).filter(Boolean));
    if(alive.current){if(!edited.current){setIntent(state.intent??'');setSavedIntent(state.intent??'');}setReferences(visibleReferences(state.references.filter(a=>a.taskId===task.id||adopted.has(a.id))));setLoading(false);}
  },[task.id,kind]);
  useEffect(()=>{
    alive.current=true;
    const refresh=()=>{void load().catch(e=>{if(alive.current){retry.current=load;setError(referenceError(e));setLoading(false);}});};
    refresh();const off=window.gravity.creative?.onChanged?.(refresh);
    return()=>{alive.current=false;off?.();};
  },[load]);
  async function run(action:()=>Promise<unknown>){
    if(disabled||lock.current)return;retry.current=action;lock.current=true;setBusy(true);setError('');
    try{await action();if(alive.current)await load();}
    catch(e){if(alive.current)setError(referenceError(e));}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function saveIntent(){
    if(savingIntent.current)return savingIntent.current;
    if(!edited.current||intent.trim()===savedIntent)return;
    const value=intent.trim();
    const pending=window.gravity.creative.saveIntent(task.id,kind,value).then(()=>{if(alive.current){setSavedIntent(value);edited.current=false;}});
    savingIntent.current=pending;
    try{await pending;}finally{savingIntent.current=null;}
  }
  useImperativeHandle(ref,()=>({getIntent:()=>intent,openReplica:async()=>{
    if(lock.current)throw Error('参考仍在处理中，请完成后再继续');
    if(onStartVideo){await saveIntent();onStartVideo();return;}
    if(!window.gravity.replica)throw Error('请先接通参考音视频拆解，再按参考制作');
    await saveIntent();setReplicaOpen(true);
  },saveIntent:async()=>{if(lock.current)throw Error("参考仍在处理中，请完成后再生成。");await saveIntent();}}));
  const Icon=kind==='video'?Video:Images;
  const intentEditor=(<div className="space-y-2">
      <label className="block text-sm font-medium" htmlFor={`reference-intent-${task.id}`}>{isIndependentCreation(task)?'你打算做什么？':'我的创作想法'} {!isIndependentCreation(task)&&<span className="font-normal text-muted-foreground">可选</span>}</label>
      <textarea id={`reference-intent-${task.id}`} rows={3} maxLength={4000} disabled={disabled||loading||!!savingIntent.current} value={intent} onChange={e=>{edited.current=true;setIntent(e.target.value);}} className="block w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm" placeholder={isIndependentCreation(task)?'主题、内容、受众和表达方式都由你决定，之后也可以调整。':kind==='video'?'例如：想借鉴开头和剪辑节奏，拍我自己的下班生活；不露脸，保留环境声。':'例如：喜欢这组图的构图和配色，内容换成我的独居日常；不要照搬原文。'}/>
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground">写下想借鉴的部分、自己的内容和不想要的效果。生成文案前会保存并使用。</p><Button type="button" size="sm" variant="outline" disabled={disabled||busy||loading||intent.trim()===savedIntent} onClick={()=>void run(saveIntent)}>{intent.trim()===savedIntent?(savedIntent?'想法已保存':'保存想法'):'保存想法'}</Button></div>
    </div>);
  return <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={isIndependentCreation(task)?'创作想法与参考':`参考${noun}`}>
    {workGuide&&!guideSaved&&<p className="text-sm text-muted-foreground">查找时沿用本任务的平台和推广目标，默认按旁白演示、分步展示筛选作品。</p>}
    {workGuide&&window.gravity.creative.workState&&<CreativeWorksPanel platformOnly taskId={task.id} kind={kind} guidance={workGuide} disabled={!!disabled||busy}
      beforeRecommend={async()=>{if(!guideSaved){await window.gravity.creative.saveGuidance(task.id,kind,workGuide);setGuideSaved(true);}}}
      onSelected={()=>{}}/>}
    {isIndependentCreation(task)&&intentEditor}
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="flex items-center gap-2 font-semibold"><Icon size={19}/>参考{noun}<span className="text-sm font-normal text-muted-foreground">可选</span></h3><p className="mt-1 text-sm text-muted-foreground">可以先看参考，再写文案。添加后会保存在当前作品中。</p></div>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={disabled||busy} onClick={()=>void run(()=>window.gravity.creative.import(task.id,kind,''))}><Upload size={16}/>导入参考{noun}</Button><Button type="button" size="sm" variant="outline" disabled={disabled||busy} aria-expanded={linkOpen} onClick={()=>setLinkOpen(!linkOpen)}><Link2 size={16}/>粘贴参考链接</Button><Button type="button" size="sm" variant="outline" disabled={disabled||busy} onClick={()=>void run(()=>window.gravity.creative.search(task.id,kind,task.topic))}><Search size={16}/>去平台找参考</Button></div>
    </header>
    {linkOpen&&<div className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 text-sm">参考链接<input aria-label={`参考${noun}链接`} type="text" maxLength={4000} className="mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2" value={url} disabled={disabled||busy} onChange={e=>setUrl(e.target.value)} placeholder="可以粘贴完整分享文字或原作品链接"/></label><Button type="button" disabled={disabled||busy||!url.trim()} onClick={()=>void run(async()=>{await saveIntent();await window.gravity.creative.fetchReference(task.id,kind,url.trim(),`参考${noun}`);})}>读取参考</Button></div>}
    {linkOpen&&kind==='video'&&<p className="text-sm text-muted-foreground">只读取你提供的作品。平台限制公开读取时，可以导入原视频。</p>}
    {busy?<p role="status" className="text-sm">正在读取你提供的参考…</p>:loading?<p role="status" className="text-sm text-muted-foreground">正在读取参考…</p>:!references.length&&!error&&<p className="text-sm text-muted-foreground">当前作品还没有参考{noun}，也可以直接按自己的想法创作。</p>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}<Button type="button" variant="link" size="sm" disabled={disabled||busy} onClick={()=>void run(retry.current??load)}>重新读取</Button></p>}
    {!isIndependentCreation(task)&&intentEditor}
    {!!references.length&&<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{references.map(asset=><figure key={asset.id} className="min-w-0 space-y-2">
      {playbackReference(asset)?<PlaybackFrames asset={asset}/>:asset.filePath?(asset.type==='video'?<ReferenceVideo taskId={task.id} asset={asset}/>:<img src={fileUrl(asset.filePath)} alt={asset.title} loading="lazy" className="aspect-video w-full rounded-lg bg-muted object-contain"/>):<p className="text-sm text-muted-foreground">原文件暂不可用，请重新导入。</p>}
      <figcaption className="break-words text-sm">{asset.title}</figcaption>
      {asset.tags?.includes('reference-playback-recording')&&<p className="text-sm text-muted-foreground">连续视频和网页音轨已保存，可播放核对。参考分析与分镜进度请看制作流程。</p>}
    </figure>)}</div>}
    {kind==='video'&&(onStartVideo||window.gravity.replica)&&<div ref={replicaSection}><Button type="button" variant="outline" disabled={disabled||busy} aria-expanded={onStartVideo?undefined:replicaOpen} onClick={()=>onStartVideo?void run(async()=>{await saveIntent();onStartVideo();}):setReplicaOpen(!replicaOpen)}>{onStartVideo?'继续参考视频制作':'按参考复刻'}</Button>{onStartVideo&&references.some(a=>a.filePath)&&<Button variant="outline" disabled={disabled||busy} onClick={()=>setReplicaOpen(!replicaOpen)}>用现有视频剪辑成片</Button>}{replicaOpen&&<ReferenceReplicaPanel task={task} references={references} disabled={disabled||busy}/>}</div>}
  </section>;
});

// 完整视频已包含连续画面；旧采样仅隐藏，保留历史制作单的引用。
function visibleReferences(assets:Asset[]):Asset[]{
  const completeSources=new Set(assets.filter(a=>!a.deletedAt&&a.type==='video'&&a.filePath&&!playbackReference(a)).map(a=>a.sourceMeta?.platformUrl).filter(Boolean));
  return assets.filter(a=>!a.deletedAt&&!(playbackReference(a)&&a.sourceMeta?.platformUrl&&completeSources.has(a.sourceMeta.platformUrl)));
}

function ReferenceVideo({taskId,asset}:{taskId:string;asset:Asset}){
  const [path,setPath]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let live=true;setPath('');setError('');
    const prepare=window.gravity.creative.referencePreview;
    if(!prepare){setPath(asset.filePath??'');return;}
    prepare(taskId,asset.id).then(p=>{if(live)setPath(p);}).catch(e=>{if(live)setError(referenceError(e));});
    return()=>{live=false;};
  },[taskId,asset.id,asset.filePath,attempt]);
  if(error)return <div role="alert" className="space-y-2 text-sm"><p>参考视频已保存，预览暂不可用：{error}</p><div className="flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={()=>setAttempt(n=>n+1)}>重新准备预览</Button>{asset.filePath&&<OpenInPlayer filePath={asset.filePath} label="用系统播放器查看"/>}</div></div>;
  if(!path)return <p role="status" className="text-sm text-muted-foreground">参考视频已保存，正在准备可播放的预览…</p>;
  return <video controls preload="metadata" src={fileUrl(path)} aria-label={asset.title} onError={()=>setError('播放器未能加载，请重新准备预览。')} className="aspect-video w-full rounded-lg bg-muted object-contain"/>;
}

function PlaybackFrames({asset}:{asset:Asset}){
 const capture=playbackReference(asset)!;
 return <div className="space-y-2"><p className="text-sm">已读取 {capture.frames.length} 个播放画面 · 未读取声音和连续动作</p><div className="grid grid-cols-2 gap-2">{capture.frames.map(frame=><figure key={frame.filePath}><img src={fileUrl(frame.filePath)} alt={`网页播放画面 ${frame.time.toFixed(1)} 秒`} className="aspect-video w-full rounded-lg bg-muted object-contain"/><figcaption className="text-sm text-muted-foreground">{frame.time.toFixed(1)} 秒</figcaption></figure>)}</div><p className="text-sm text-muted-foreground">{capture.analysis?'画面分析已保存，生成文案时会结合你的创作想法。':'播放画面已保存，尚未完成视觉分析；生成时不会声称已理解这些画面。'}</p></div>;
}
