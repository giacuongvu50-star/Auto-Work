import CreationAccess, { useCreationAccess } from './CreationAccess';
import {useCallback,useEffect,useRef,useState} from 'react';
import { confirmDialog } from '@/lib/uiDialog';
import {creationTitleFromIntent, CHANNELS, CHANNEL_LABELS, CHANNEL_SELECTABLE_FORMATS, type Channel, type ContentFormat} from '@gravity/core';
import ChannelIcon from '../layout/ChannelIcon';
import type {GeneratedContent,PlanTask} from '@gravity/core';
import {ArrowLeft,Plus,PencilLine} from 'lucide-react';
import StudioPanel from '../content/video/studio/StudioPanel';
import AssistedCreativePanel from '../content/workspace/conversation/AssistedCreativePanel';
import WorkshopDraft from '../content/workspace/drafts/WorkshopDraft';
import {Button} from '../ui/button';
const labels={copy:'文案创作',image:'图片创作',video:'视频创作',script:'视频脚本'};
type Mode=keyof typeof labels;
export function independentMode(task: PlanTask): Mode {
 for (const mode of ['video', 'script', 'image', 'copy'] as const) {
  if (task.goal.startsWith(`[${mode}]`)) return mode;
 }
 return task.format === 'video_script' ? 'script' : 'copy';
}
export default function IndependentCreationPage({profileId,mode,active,onBack,onAssets,onOpenSettings,initialTaskId,backLabel='返回工作台'}:{profileId:string;mode:Mode;active:boolean;onBack:()=>void;onAssets?:()=>void;onOpenSettings?:()=>void;initialTaskId?:string;backLabel?:string}) {
 const access = useCreationAccess(active);
 const [tasks,setTasks]=useState<PlanTask[]>([]),[contents,setContents]=useState<GeneratedContent[]>([]),[picked,setPicked]=useState(initialTaskId??'');
 const memoryKey = 'gravity.lastCreation.' + profileId + '.' + mode;
 const restoredKey = useRef('');
 useEffect(()=>{
  if (!tasks.length || restoredKey.current === memoryKey) return;
  restoredKey.current = memoryKey;
  if (initialTaskId || picked) return;
  const last = localStorage.getItem(memoryKey);
  if(last && tasks.some(row=>row.id===last && independentMode(row)===mode)) setPicked(last);
 },[tasks, memoryKey, initialTaskId, picked, mode]);
 useEffect(()=>{
  if(picked && tasks.some(row=>row.id===picked && independentMode(row)===mode)) localStorage.setItem(memoryKey,picked);
 },[picked,tasks,mode,memoryKey]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[view,setView]=useState<'copy'|'image'|'video'>(mode==='script'?'copy':mode);
 const [pendingChannel,setPendingChannel]=useState<Channel|null>(null),[idea,setIdea]=useState(''),[dirty,setDirty]=useState(false);
 const pendingTask=useRef<PlanTask|null>(null);
 const lock=useRef(false),live=useRef(true),nameComposing=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const matches=(t:PlanTask)=>independentMode(t) === mode;
 const refresh=useCallback(async()=>{
  const [rows,docs]=await Promise.all([window.gravity.creations.list(),window.gravity.content.list() as Promise<GeneratedContent[]>]);
  if(live.current){setTasks(rows);setContents(docs);}
 },[]);
 async function create(channel:Channel){
  if(lock.current||!idea.trim())return;lock.current=true;setBusy(true);setError('');
  try{
   const task=pendingTask.current??await window.gravity.creations.create({profileId,topic:creationTitleFromIntent(idea),goal:`[${mode}] 按用户在创作流程中填写的想法制作，仅保存作品，不安排发布。`,channel,format:creationFormat(mode,channel)});
   pendingTask.current=task;
   await window.gravity.creative.saveIntent(task.id,mode==='video'||mode==='script'?'video':'image',idea.trim());
   pendingTask.current=null;
   if(live.current){setIdea('');setPendingChannel(null);setTasks(rows=>[...rows.filter(row=>row.id!==task.id),task]);setPicked(task.id);setView(mode==='script'?'copy':mode);await refresh();}
  }catch(e){if(live.current)setError(e instanceof Error?e.message:'暂时无法打开创作工具，请重试');}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 useEffect(()=>{void refresh().catch(e=>setError(String(e.message??e)));return window.gravity.plan.onEvent(()=>void refresh().catch(e=>setError(String(e.message??e))));},[refresh]);
 const available=tasks.filter(matches),task=available.find(t=>t.id===picked);
 const channels=CHANNELS.filter(channel=>CHANNEL_SELECTABLE_FORMATS[channel].includes(creationFormat(mode,channel)));
 async function selectWork(id:string){if(dirty&&!(await confirmDialog('当前作品有未保存的修改，是否放弃修改并切换作品？')))return;setDirty(false);if(!id)localStorage.removeItem(memoryKey);setPicked(id);setError('');setView(mode==='script'?'copy':mode);}
 function startNew(){selectWork('');}
 const [toolBusy,setToolBusy]=useState(false),[editingName,setEditingName]=useState(false),[title,setTitle]=useState('');
 async function rename(){
  if(!task||busy||nameComposing.current||!title.trim())return;setBusy(true);setError('');
  try{const updated=await window.gravity.creations.rename(task.id,title.trim());if(live.current){setTasks(rows=>rows.map(row=>row.id===updated.id?updated:row));setEditingName(false);}}
  catch(e){if(live.current)setError(e instanceof Error?e.message:'改名未完成，请重试');}
  finally{if(live.current)setBusy(false);}
 }
 useEffect(()=>setEditingName(false),[picked]);
 return <section className="independent-creation-page" hidden={!active} aria-label={`${labels[mode]}页面`}>
  <header className="creation-page-heading"><button onClick={onBack}><ArrowLeft size={17}/>{backLabel}</button><h1>{labels[mode]}</h1><p>{task ? `面向${CHANNEL_LABELS[task.channel]}创作，内容由你决定，想法可以继续修改。` : "先选择发布渠道，再说说你打算做什么。"}</p></header>
  <CreationAccess access={access} view={view} onSettings={onOpenSettings}/>
  <div className="independent-creation-toolbar"><label>当前作品<select aria-label="当前作品" value={picked} disabled={busy||toolBusy} onChange={e=>selectWork(e.target.value)}><option value="">开始新的创作</option>{available.map(t=><option key={t.id} value={t.id}>{t.topic} · {t.id.slice(-6)}</option>)}</select></label>{task&&<Button variant="ghost" disabled={busy||toolBusy||task.status==='generating'} onClick={()=>{setTitle(task.topic);setEditingName(true);}}><PencilLine size={16}/>重命名</Button>}<Button variant="outline" disabled={busy||toolBusy} onClick={startNew}><Plus size={16}/>新建作品</Button>{onAssets&&<Button variant="ghost" onClick={onAssets}>我的素材</Button>}</div>
  {editingName&&task&&<form className="creation-rename" onSubmit={e=>{e.preventDefault();void rename();}}><label htmlFor={`creation-name-${mode}`}>作品名称</label><input autoFocus id={`creation-name-${mode}`} value={title} onCompositionStart={()=>{nameComposing.current=true;}} onCompositionEnd={()=>{nameComposing.current=false;}} onKeyDown={e=>{if(e.key==='Enter'&&(nameComposing.current||e.nativeEvent.isComposing||e.keyCode===229))e.preventDefault();}} maxLength={100} disabled={busy} onChange={e=>setTitle(e.target.value)}/><Button disabled={busy||!title.trim()} type="submit">保存名称</Button><Button type="button" variant="ghost" disabled={busy} onClick={()=>setEditingName(false)}>取消</Button></form>}
  {error&&<div role="alert"><p>{error}</p></div>}
  {!task?<section className="creation-channel-step" aria-labelledby={`creation-channel-${mode}`}>
   <h2 id={`creation-channel-${mode}`}>准备发布到哪里？</h2>
   <p>选择渠道后，会按对应的内容形式和尺寸协助你创作。</p>
   <div className="creation-channel-options">{channels.map(channel=><button type="button" key={channel} disabled={busy||!!pendingTask.current} onClick={()=>{setPendingChannel(channel);pendingTask.current=null;}}><ChannelIcon channel={channel} size={32}/><span>{CHANNEL_LABELS[channel]}</span></button>)}</div>
   {(mode==='video'||mode==='script')&&<p className="creation-channel-note">当前视频制作支持小红书、抖音和 B 站。</p>}
   {pendingChannel&&<form className="space-y-3 mt-4" onSubmit={e=>{e.preventDefault();void create(pendingChannel);}}><label htmlFor="new-creation-idea">你打算做什么？ · {CHANNEL_LABELS[pendingChannel]}</label><textarea id="new-creation-idea" className="block w-full rounded-lg border p-3" rows={4} maxLength={4000} disabled={busy||!!pendingTask.current} value={idea} onChange={e=>setIdea(e.target.value)} placeholder="主题、受众和表达方式都由你决定，之后可以继续调整。"/><Button type="submit" disabled={busy||!idea.trim()}>{pendingTask.current?'重试保存想法':'开始创作'}</Button></form>}
   {busy&&<p role="status">正在打开创作工具…</p>}
  </section>:<div key={task.id}>
   {view==='copy'?<WorkshopDraft independent textModelMissing={access?.text==='mock'} onUnsavedChange={setDirty} onBusyChange={setToolBusy} memoryKey={`independent:${profileId}:${task.id}`} contents={contents} tasks={[task]} onSaved={refresh} onNavigate={()=>{}} onCreateTaskMedia={(_,kind)=>setView(kind)}/>:view==='image'?<StudioPanel guidedImage kind="image" tasks={[task]} memoryKey={`independent:${task.id}`} onClose={()=>mode==='image'?onBack():setView('copy')} onOpenAssets={onAssets} onBusyChange={setToolBusy} onGenerated={()=>void refresh()}/>:<AssistedCreativePanel kind="video" tasks={[task]} onGenerated={()=>void refresh()}/>}
   {view!==(mode==='script'?'copy':mode)&&<Button variant="ghost" onClick={()=>setView(mode==='script'?'copy':mode)}>返回{labels[mode]}</Button>}
  </div>}
 </section>;
}

export function creationFormat(mode:Mode,channel:Channel):ContentFormat {
 return mode==='video'||mode==='script'?'video_script':channel==='zhihu'?'article':'note';
}
