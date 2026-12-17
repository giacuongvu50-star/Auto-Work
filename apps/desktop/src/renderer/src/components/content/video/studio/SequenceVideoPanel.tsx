import {useWanAvailability,WanAvailabilityNotice} from './useWanAvailability';
import VideoScriptAssistant from './VideoScriptAssistant';
import { useEffect, useState, useRef } from 'react';
import type { ContentVariant, PlanTask } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useWorkshopMemory } from '../../workspace/tasks/useWorkshopMemory';
import { useMediaJobs, mediaJobBusy } from '../../generation/useMediaJobs';
import WorkshopTaskSelect from '../../workspace/tasks/WorkshopTaskSelect';
import MediaProgress from '../../generation/MediaProgress';
import OpenInPlayer from '../../generation/OpenInPlayer';

function readRecord(raw:string):Record<string,unknown> {
 try {const value=JSON.parse(raw);return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}
}

export default function SequenceVideoPanel({mode,tasks,sourceVariant,onGenerated,onUseMedia}: {
 mode:'story'|'narrated';tasks:PlanTask[];sourceVariant?:ContentVariant;
 onGenerated?:(info:{filePath:string;mimeType:string})=>void;
 onUseMedia?:(paths:string[],kind:'image'|'video')=>void;
}) {
 const available=tasks.filter(t=>t.format==='video_script');
 const [picked,setPicked]=useWorkshopMemory('task:video');
 const task=available.find(t=>t.id===picked)??available[0];
 const taskId=task?.id??'';
 const sourceKey=`${taskId}:${task?.contentId??''}:${sourceVariant?.id??''}`;
 const [loadedSource,setLoadedSource]=useState<{key:string;variant?:ContentVariant}>();
 const source=sourceVariant??(loadedSource?.key===sourceKey?loadedSource.variant:undefined);
 const variantId=source?.id??'default';
 const [loading,setLoading]=useState(false);
 const [draft,setDraft]=useWorkshopMemory(`video-draft:${mode}:${taskId}:${variantId}`);
 const [settings,setSettings]=useWorkshopMemory(`video-settings:${mode}:${taskId}`);
 const options=readRecord(settings);
 const wanService=useWanAvailability(mode==='story');
 const modelId=options.modelId==='wan3.0-video'?'wan3.0-video':options.modelId==='MiniMax-H3'?'MiniMax-H3':'MiniMax-H3-Lite';
 const quality=options.quality==='ultra'?'ultra':'standard';
 const voice=options.voice==='female'?'female':'male';
 const duration=[4,5,8,10,15].includes(Number(options.duration))?Number(options.duration):5;
 const [localBusy,setBusy]=useState(false),[error,setError]=useState('');
 const [result,setResult]=useState<{filePath:string;durationSec?:number;scope:string}>();
 const {jobs,refresh,error:queueError}=useMediaJobs();
 const job=[...jobs].reverse().find(j=>j.taskId===taskId&&j.variantId===variantId&&j.scope===mode);
 const busy=localBusy||mediaJobBusy(job);
 const readOnly=!task||['published','skipped','generating'].includes(task.status);
 const parsed=readRecord(draft);
 const script=typeof parsed.script==='string'?parsed.script:source?.body??'';
 const continuity=typeof parsed.continuity==='string'?parsed.continuity:'';
 const scenes:string[]=Array.isArray(parsed.scenes)&&parsed.scenes.length>=2&&parsed.scenes.length<=6&&parsed.scenes.every(s=>typeof s==='string')?parsed.scenes:['','',''];
 const update=(value:object)=>setDraft(JSON.stringify({...parsed,...value}));
 const updateSettings=(value:object)=>setSettings(JSON.stringify({...options,...value}));
 const scope=useRef('');scope.current=`${mode}:${taskId}:${variantId}`;
 useEffect(()=>{let cancelled=false;setResult(undefined);setError('');setLoading(true);
  Promise.resolve(sourceVariant??(task?.contentId?window.gravity.content.get(task.contentId).then(c=>c?.variants[0]):undefined)).then(v=>{if(!cancelled)setLoadedSource({key:sourceKey,variant:v});}).catch(e=>{if(!cancelled)setError(String(e));}).finally(()=>{if(!cancelled)setLoading(false);});
  return()=>{cancelled=true;};
 },[taskId,task?.contentId,sourceVariant?.id]);
 async function start() {
  if(readOnly||busy||loading)return;
  if(mode==='story'&&modelId==='wan3.0-video'&&!wanService.available){setError(wanService.reason);return;}
  const requested=scope.current;setBusy(true);setError('');setResult(undefined);
  try {
   const status=await window.gravity.settings.minimaxKeyStatus();
   if(scope.current!==requested)return;
   if(!status.configured||status.accessError)throw new Error(status.accessError||'请先在设置中配置 MiniMax 按量付费密钥');
   if(mode==='story'&&(scenes.length<2||scenes.length>6||scenes.some(s=>!s.trim())))throw new Error('请填写每个分镜的画面描述');
   if(mode==='narrated'&&!script.trim())throw new Error('请先填写解说文案');
   await window.gravity.mediaJobs.start({taskId,variantId,kind:mode==='story'?'video':'explain',scope:mode,pages:mode==='story'?scenes.map((text,index)=>({index,input:{taskId,prompt:[continuity?`全片统一设定：${continuity}`:'',`第 ${index+1} / ${scenes.length} 镜：${text}`].filter(Boolean).join('\n'),modelId,resolution:modelId==='MiniMax-H3-Lite'?'480P':modelId==='wan3.0-video'?(quality==='ultra'?'1080P':'720P'):(quality==='ultra'?'2K':'768P'),duration,ratio:task?.channel==='douyin'?'9:16':'16:9'}})):[{index:0,input:{taskId,script,title:source?.title??task?.topic??'',voice,targetSeconds:60}}]});
   await refresh();
  }catch(e){if(scope.current===requested)setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 async function compose() {
  if(!job||busy)return;const requested=scope.current;setBusy(true);setError('');
  try {const output=await window.gravity.video.composeStory(job.id);if(!output.ok||!output.filePath)throw new Error(output.error||'拼接未完成');if(scope.current===requested)setResult({filePath:output.filePath,durationSec:output.durationSec,scope:requested});onGenerated?.({filePath:output.filePath,mimeType:'video/mp4'});}
  catch(e){if(scope.current===requested)setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 const completed=job?.pages.filter(p=>p.state==='succeeded').length??0;
 const narratedResult=mode==='narrated'?job?.pages[0]?.result:undefined;
 const notified=useRef('');
 useEffect(()=>{if(narratedResult?.ok&&narratedResult.filePath&&notified.current!==job?.id){notified.current=job!.id;onGenerated?.({filePath:narratedResult.filePath,mimeType:'video/mp4'});}},[job?.id,narratedResult?.filePath]);
 const stateLabel=job?({queued:'排队中',running:'生成中',succeeded:'已完成',partial:'部分完成',failed:'生成失败',paused:'已暂停',interrupted:'执行中断',cancelled:'已结束'}[job.state]):'';
 const filePath=(result?.scope===scope.current?result.filePath:undefined)??(narratedResult?.ok?narratedResult.filePath:undefined);
 const canCompose=mode==='story'&&!!job&&completed===job.pages.length&&!job.pages.some(p=>p.result?.placeholder);
 async function jobAction(action:'resume'|'pause'|'cancel') {if(!job)return;try{await window.gravity.mediaJobs[action](job.id);await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}}
 return <section className="generation-sequence" aria-label={mode==='story'?'分镜故事创作':'配音解说创作'}>
  <WorkshopTaskSelect tasks={available} value={taskId} onChange={setPicked} disabled={busy} label="来源任务"/>
  {!task&&<p>请先创建视频脚本任务，再制作视频。</p>}
  {readOnly&&task&&<p>此任务当前仅供查看，请在任务看板恢复后继续制作。</p>}
  <div className="generation-sequence-grid">
   <div className="generation-sequence-editor">
    <h3>{source?.title??task?.topic??'准备视频内容'}</h3>
    <VideoScriptAssistant taskId={taskId} variantId={variantId} type={mode} duration={mode==='story'?duration:60} shotCount={mode==='story'?scenes.length:undefined} currentDraft={mode==='story'?JSON.stringify({continuity,scenes}):script} disabled={busy||readOnly||loading} onApply={draft=>update(mode==='story'?{continuity:draft.continuity,scenes:draft.scenes}:{script:draft.script})}/>
    {mode==='narrated'?<><label htmlFor="narration-script">解说文案</label><Textarea id="narration-script" value={script} disabled={busy||readOnly||loading} maxLength={12000} onChange={e=>update({script:e.target.value})} placeholder="输入完整解说内容，系统整理为图文卡片并添加配音…"/><p>以标题、要点卡片和配音组成视频，无人物出镜；约 1 分钟，实际时长随文案变化。</p></>:<>
     {source?.body&&<details><summary>查看本任务原脚本</summary><p className="whitespace-pre-wrap">{source.body}</p></details>}
     <label htmlFor="story-continuity">全片统一设定</label><Textarea id="story-continuity" value={continuity} maxLength={1000} disabled={busy||readOnly||loading} onChange={e=>update({continuity:e.target.value})} placeholder="人物外貌、服装、场景、光线与画风，各镜头共用…"/>
     {scenes.map((text,index)=><div className="generation-story-shot" key={index}><div className="flex justify-between items-center"><label htmlFor={`story-shot-${index}`}>镜头 {index+1}</label><Button variant="ghost" disabled={busy||readOnly||scenes.length<=2} onClick={()=>update({scenes:scenes.filter((_,i)=>i!==index)})}>删除镜头 {index+1}</Button></div><Textarea id={`story-shot-${index}`} maxLength={5000} value={text} disabled={busy||readOnly||loading} onChange={e=>update({scenes:scenes.map((s,i)=>i===index?e.target.value:s)})} placeholder="写明起始画面、人物动作、镜头运动与结束状态；对白和声音按需填写。"/></div>)}
     <Button variant="outline" disabled={busy||readOnly||scenes.length>=6} onClick={()=>update({scenes:[...scenes,'']})}>添加镜头</Button>
    </>}
   </div>
   <aside className="generation-sequence-settings"><h3>生成设置</h3>
    {mode==='story'?<>{modelId==='wan3.0-video'&&<WanAvailabilityNotice service={wanService}/>}<label htmlFor="story-model">视频模型</label><select id="story-model" value={modelId} disabled={busy||readOnly||loading} onChange={e=>updateSettings({modelId:e.target.value})}><option value="MiniMax-H3-Lite">快速预览 · H3 Lite · 480P</option><option value="MiniMax-H3">MiniMax H3</option><option value="wan3.0-video" disabled={!wanService.available}>Wan 3.0{wanService.available?'':'（暂不可用）'}</option></select><label htmlFor="story-quality">生成质量</label><select id="story-quality" value={modelId==='MiniMax-H3-Lite'?'preview':quality} disabled={modelId==='MiniMax-H3-Lite'||busy||readOnly||loading} onChange={e=>updateSettings({quality:e.target.value})}>{modelId==='MiniMax-H3-Lite'&&<option value="preview">快速预览 · 480P</option>}<option value="standard">标准 · {modelId==='wan3.0-video'?'720P':'768P'}</option><option value="ultra">超清 · {modelId==='wan3.0-video'?'1080P':'2K'}</option></select><label htmlFor="story-duration">每镜时长</label><select id="story-duration" value={duration} disabled={busy||readOnly||loading} onChange={e=>updateSettings({duration:Number(e.target.value)})}>{[4,5,8,10,15].map(n=><option value={n} key={n}>{n} 秒</option>)}</select><p>{scenes.length} 个镜头 · 预计 {scenes.length*duration} 秒。每镜单独调用视频服务并计费，拼接不再次调用模型。</p><p>统一设定用于引导连续性，跨镜头人物一致性仍需观看检查。保留各片段原声，不额外合成配音。</p></>:<><label htmlFor="narration-voice">配音声音</label><select id="narration-voice" value={voice} disabled={busy||readOnly||loading} onChange={e=>updateSettings({voice:e.target.value})}><option value="male">沉稳男声</option><option value="female">清晰女声</option></select><p>图文卡片与字幕自动排版，使用文本规划服务和 MiniMax 配音，导出 720P MP4。</p></>}
    <Button disabled={busy||readOnly||loading||!window.gravity.mediaJobs||(mode==='story'&&modelId==='wan3.0-video'&&!wanService.available)} onClick={()=>void start()}>{busy?'正在制作…':mode==='story'?`生成 ${scenes.length} 个分镜`:'生成配音解说视频'}</Button>
    {(error||queueError)&&<p role="alert">{error||queueError}</p>}
    {job&&<div className="space-y-3"><p role="status">{completed} / {job.pages.length} 项已完成 · {job.message??stateLabel}</p><MediaProgress job={job}/>
     {job.pages.map(page=><div key={page.index}><span>{mode==='story'?`镜头 ${page.index+1}`:'解说视频'}</span>{page.result?.filePath&&<OpenInPlayer filePath={page.result.filePath}/>} {page.result?.error&&<p role="alert">{page.result.error}</p>}</div>)}
     <div className="flex flex-wrap gap-2">{mediaJobBusy(job)?<Button variant="outline" onClick={()=>void jobAction('pause')}>暂停后续生成</Button>:['paused','interrupted','failed','partial'].includes(job.state)?<Button variant="outline" onClick={()=>void jobAction('resume')}>核对后继续未完成项</Button>:null}{['paused','interrupted','failed','partial'].includes(job.state)&&<Button variant="ghost" onClick={()=>void jobAction('cancel')}>结束本批，保留成果</Button>}</div>
     {canCompose&&<Button disabled={busy||readOnly||loading} onClick={()=>void compose()}>按镜头顺序拼接成片</Button>}
    </div>}
    {filePath&&<div className="space-y-2"><p>成片已保存至当前任务素材库。</p><OpenInPlayer filePath={filePath}/>{onUseMedia&&<Button variant="outline" onClick={()=>onUseMedia([filePath],'video')}>使用成片准备发布</Button>}</div>}
   </aside>
  </div>
 </section>;
}
