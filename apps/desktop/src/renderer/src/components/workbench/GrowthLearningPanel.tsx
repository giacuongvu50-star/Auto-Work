import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { CHANNEL_SELECTABLE_FORMATS, FORMAT_LABELS, type ContentFormat, type GrowthIdea, type GrowthInsight, type GrowthLearningState } from '@gravity/core';
import GrowthReport from './GrowthReport';
import './growth-learning.css';

const time = (value: number) => new Date(value).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
export default function GrowthLearningPanel({profileId,active,onOpenTask,onOpenData,recordIds}:{recordIds?:string[];profileId:string;active:boolean;onOpenTask:(id:string)=>void;onOpenData?:()=>void}) {
  const [state,setState] = useState<GrowthLearningState>();
  const [error,setError] = useState('');
  const [actionError,setActionError] = useState('');
  const [busy,setBusy] = useState(false);
  const [selection,setSelection] = useState<{insight:GrowthInsight;idea:GrowthIdea}>();
  const [topic,setTopic] = useState(''), [date,setDate] = useState(''), [format,setFormat] = useState<ContentFormat>('note');
  const [created,setCreated] = useState<{id:string;title:string}>();
  const live = useRef(true), revision = useRef(0), formRef = useRef<HTMLFormElement>(null);
  useEffect(()=>{live.current=true;return()=>{live.current=false;revision.current++;};},[]);
  const refresh = useCallback(async()=>{
    const version = ++revision.current;
    try {
      if (!window.gravity.growthLearning) throw Error('请更新并重新打开客户端，加载作品复盘。');
      const next = await window.gravity.growthLearning.state(profileId);
      if (live.current && version===revision.current) {setState(next);setError('');}
    } catch (e) {if(live.current && version===revision.current)setError(e instanceof Error?e.message:'复盘读取失败，请重试');}
  },[profileId]);
  useEffect(()=>{
    if(!active)return;void refresh();
    const unsubscribe=window.gravity.growthLearning?.onChanged(()=>void refresh());
    return()=>{revision.current++;unsubscribe?.();};
  },[active,refresh]);
  useEffect(()=>{if(selection)formRef.current?.querySelector('input')?.focus();},[selection]);
  const control=async(command:'refresh'|'pause'|'resume')=>{
    setBusy(true);setError('');
    try {await window.gravity.growthLearning.control(profileId,command);if(live.current)await refresh();}
    catch(e){if(live.current)setError(e instanceof Error?e.message:'操作未完成，请重试');}
    finally{if(live.current)setBusy(false);}
  };
  const choose=(insight:GrowthInsight,idea:GrowthIdea)=>{
    setTopic(idea.topic);setDate(new Date().toLocaleDateString('en-CA'));setFormat(insight.signal.format??CHANNEL_SELECTABLE_FORMATS[insight.signal.channel][0]);setSelection({insight,idea});setCreated(undefined);setActionError('');
  };
  const adopt=async()=>{
    if(!selection||busy)return;setBusy(true);setActionError('');
    try {
      const result=await window.gravity.growthLearning.adopt({profileId,insightId:selection.insight.id,ideaId:selection.idea.id,topic,date,format});
      if(live.current){setCreated({id:result.taskId,title:topic});setSelection(undefined);await refresh();}
    }catch(e){if(live.current)setActionError(e instanceof Error?e.message:'安排失败，内容已保留，请重试');}
    finally{if(live.current)setBusy(false);}
  };
  const insights = state?.insights.filter(i=>!recordIds||recordIds.includes(i.recordId)) ?? [];
  return <section className="growth-learning" aria-labelledby="growth-learning-title">
    <header className="gl-heading"><div><h2 id="growth-learning-title">内容复盘</h2><p>看懂原因，接着做下一条。</p></div><div className="gl-controls">
      <button className="wb-link" disabled={busy||!state} onClick={()=>void control(state?.enabled?'pause':'resume')}>{state?.enabled?'暂停自动复盘':'开启自动复盘'}</button>
      <button className="wb-refresh" disabled={busy||state?.running} onClick={()=>void control('refresh')}><RefreshCw size={14}/>{state?.running?'正在复盘…':'检查新数据'}</button>
    </div></header>
    <p className="gl-status" role="status">{state?.running?'正在分析作品…':!state?(error?'暂时无法读取。':'正在读取…'):state.error?state.message:''}{state?.checkedAt&&<small>上次检查 {time(state.checkedAt)}</small>}</p>
    {(error||state?.error)&&<p className="gl-error" role="alert">{error||state?.error} <button className="wb-link" onClick={()=>void refresh()}>重新读取</button></p>}

    {state&&!insights.length&&<div className="gl-empty"><p>第一份复盘会从已发布的作品开始。</p><span>连接作品所属账号，并在数据中心保存指标。符合条件后，这里会出现复盘与延伸选题。</span><button className="wb-link" disabled={!onOpenData} onClick={onOpenData}>查看作品数据<ArrowRight size={14}/></button></div>}
    {insights.map((insight,index)=><GrowthReport key={insight.id} insight={insight} followups={(state?.followups??[]).filter(f=>f.experiment.sourceRecordId===insight.recordId)} initiallyOpen={index===0} busy={busy} onChoose={idea=>choose(insight,idea)} onOpenTask={onOpenTask} onOpenData={onOpenData}/>)}
    <details className="gl-policy"><summary>复盘规则</summary><p>依据数据中心已保存的精确播放／阅读数据：发布满24小时、累计至少1,000，且最近7天有快照。与同账号、同形式、相近发布时长的至少3条作品比较，达到中位数的2倍才标为表现突出；样本不足时只作为观察候选。评论与话题资料帮助提出假设，不能直接证明流量原因。任务内的“复盘这条作品”可主动分析较小样本，但仍需近期精确指标，只提供待验证建议。</p><button className="wb-link" disabled={!onOpenData} onClick={onOpenData}>去数据中心读取指标<ArrowRight size={14}/></button></details>
    {selection&&<form className="gl-adoption" ref={formRef} onSubmit={e=>{e.preventDefault();void adopt();}}><h3>确认下一条的安排</h3>{actionError&&<p className="gl-error" role="alert">{actionError}</p>}<label>选题<input value={topic} maxLength={200} required disabled={busy} onChange={e=>setTopic(e.target.value)}/></label><div className="gl-form-row"><label>安排日期<input type="date" value={date} required disabled={busy} onChange={e=>setDate(e.target.value)}/></label><label>内容形式<select value={format} disabled={busy} onChange={e=>setFormat(e.target.value as ContentFormat)}>{CHANNEL_SELECTABLE_FORMATS[selection.insight.signal.channel].map(f=><option value={f} key={f}>{FORMAT_LABELS[f]}</option>)}</select></label></div><p>保留：{selection.idea.keep}<br/>这次只改：{selection.idea.change}</p><small>确认后追加一条待制作任务；制作时会沿用这份依据。</small><div className="gl-controls"><button className="wb-primary" type="submit" disabled={busy||!topic.trim()}>{busy?'正在安排…':'确认并创建任务'}</button><button className="wb-link" type="button" disabled={busy} onClick={()=>setSelection(undefined)}>暂不安排</button></div></form>}
    {created&&<p className="gl-created" role="status">已安排「{created.title}」。<button className="wb-link" onClick={()=>onOpenTask(created.id)}>打开任务<ArrowRight size={14}/></button></p>}
  </section>;
}
