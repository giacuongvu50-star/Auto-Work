import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL_SELECTABLE_FORMATS, FORMAT_LABELS, TASK_STATUS_LABELS, channelLabel, type Channel, type ContentFormat, type PlanTask } from '@gravity/core';
import type { CampaignState, CampaignTarget } from '../../../../main/analytics/growth/contentCampaign';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import ChannelIcon from '@/components/layout/ChannelIcon';

const channels: Channel[] = ['xiaohongshu','douyin','zhihu','bilibili'];
export default function ContentCampaignPanel({task,onOpenTask,onChanged,onOpenData,disabled}:{task:PlanTask;onOpenTask:(id:string)=>void;onChanged:()=>void;onOpenData?:(taskId:string, recordIds:string[])=>void;disabled?:boolean}) {
  const [open,setOpen]=useState(false),[state,setState]=useState<CampaignState>(),[error,setError]=useState(''),[loadError,setLoadError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [selected,setSelected]=useState<CampaignTarget[]>([]);
  const mounted=useRef(true), generation=useRef(0);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;};},[]);
  const refresh=useCallback(async()=>{
    const version=++generation.current;
    try { const result=await window.gravity.contentCampaign.state(task.id);if(mounted.current&&version===generation.current){setState(result);setLoadError('');} }
    catch(e){if(mounted.current&&version===generation.current)setLoadError(e instanceof Error?e.message:'任务读取失败');}
  },[task.id]);
  useEffect(()=>{if(!open)return;void refresh();const timer=setInterval(()=>void refresh(),5000);return()=>clearInterval(timer);},[open,refresh]);
  async function run(action:()=>Promise<void>) {
    if(busy)return;setBusy(true);setError('');
    try{await action();if(mounted.current){await refresh();onChanged();}}
    catch(e){if(mounted.current)setError(e instanceof Error?e.message:'本次操作未完成');}
    finally{if(mounted.current){setBusy(false);setMessage('');}}
  }
  async function prepare() {
    await run(async()=>{
      const next=await window.gravity.contentCampaign.prepare(task.id,selected);
      if(!mounted.current)return;setState(next);setSelected([]);
      const failures:string[]=[];
      for(const row of next.rows.filter(r=>selected.some(t=>t.channel===r.task.channel)&&!r.task.contentId&&r.task.status==='todo')){
        if(!mounted.current)return;setMessage(`正在为${channelLabel(row.task.channel)}生成独立稿件…`);
        try{const result=await window.gravity.contentCampaign.generate(row.task.id);if(!result.ok)failures.push(`${channelLabel(row.task.channel)}：${result.error}`);}catch(e){failures.push(`${channelLabel(row.task.channel)}：${e instanceof Error?e.message:'生成失败'}`);}
      }
      if(failures.length)throw Error(failures.join('；'));
    });
  }
  const existing=new Set(state?.rows.map(r=>r.task.channel)??[task.channel]);
  return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)} className="task-reference-context">
    <summary>多渠道创作、发布与复盘</summary>
    {open&&<div className="space-y-4 py-3">
      <p className="text-sm text-muted-foreground">围绕同一主题分别制作各平台稿件。每个渠道单独审核、排期和发布，作品数据与评论保留来源。</p>
      {!state&&!loadError&&<p role="status">正在读取任务…</p>}
      {state?.rows.map(row=>{
        const latest=row.jobs[0], meta=latest?.payload.extension;
        const resumable=meta?.phase==='needs_action'&&!meta.submittedAt;
        return <section key={row.task.id} aria-label={`${channelLabel(row.task.channel)}任务`} className="space-y-2 border-b border-border py-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong className="flex items-center gap-2"><span aria-hidden="true"><ChannelIcon channel={row.task.channel} size={24}/></span>{channelLabel(row.task.channel)} · {FORMAT_LABELS[row.task.format]}</strong><span className="text-sm">{row.task.date} · {TASK_STATUS_LABELS[row.task.status]??row.task.status}</span></div>
          {latest&&<p className="text-sm">发布进度：{meta?.phase==='published'?'已发布':meta?.phase==='reviewing'?'平台审核中':meta?.phase==='unknown'?'已提交，待核对结果':meta?.phase==='needs_action'?'需要继续处理':meta?.phase==='uploading'?'正在准备内容':meta?.phase==='submitting'?'正在提交':latest.status==='queued'?'已排期':['failed_retry','failed_abandoned','waiting_user_action'].includes(latest.status)?'未完成':latest.status} · 尝试 {latest.attemptCount} 次</p>}
          {(latest?.lastError||meta?.message||row.error)&&<p className="text-sm text-muted-foreground">{latest?.lastError||meta?.message||row.error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy||disabled} onClick={()=>onOpenTask(row.task.id)}>{row.task.contentId?'查看稿件与发布准备':'打开渠道任务'}</Button>
            {!row.task.contentId&&row.task.status==='todo'&&<Button size="sm" disabled={busy||disabled} onClick={()=>void run(async()=>{setMessage(`正在生成${channelLabel(row.task.channel)}稿件…`);const r=await window.gravity.contentCampaign.generate(row.task.id);if(!r.ok)throw Error(r.error);})}>{row.error?'重试本渠道制作':'生成本渠道稿件'}</Button>}
            {resumable&&<Button size="sm" variant="outline" disabled={busy||disabled} onClick={()=>void run(async()=>{await window.gravity.publish.resumeExtension(latest.id);})}>继续本渠道发布</Button>}
            {meta?.submittedAt&&meta.phase!=='published'&&<Button size="sm" variant="outline" disabled={busy||disabled} onClick={()=>void run(async()=>{await window.gravity.publish.inspectExtension(latest.id);})}>核对本渠道结果</Button>}
          </div>
          {row.records.map(record=><div key={record.id} className="flex flex-wrap items-center gap-3 text-sm"><a className="text-primary underline" href={record.url} target="_blank" rel="noreferrer">查看平台作品</a><Button size="sm" variant="ghost" disabled={busy||disabled} onClick={()=>void run(async()=>{window.dispatchEvent(new CustomEvent('gravity:comment-source',{detail:{taskId:row.task.id}}));setMessage('正在内置浏览器读取评论…');await window.gravity.contentCampaign.comments(row.task.id,record.id);})}>读取评论原话</Button><Button size="sm" variant="ghost" disabled={busy||disabled} onClick={()=>onOpenData?.(row.task.id,[record.id])}>到数据中心复盘</Button></div>)}
          {row.comments&&<details><summary className="text-sm">已保存 {row.comments.items.length} 条评论 · {row.comments.complete?'已看到列表末尾':'仅已读部分'} · {new Date(row.comments.capturedAt).toLocaleString()}</summary><ul className="space-y-2 py-2">{row.comments.items.map(item=><li key={item.id} className="text-sm break-words"><span className="text-muted-foreground">{item.author||'读者'}：</span>{item.text}</li>)}</ul></details>}
        </section>;
      })}
      {channels.some(c=>!existing.has(c))&&<fieldset disabled={busy||disabled} className="space-y-3"><legend className="font-medium">为这个主题增加渠道</legend>
        <div className="flex flex-wrap items-start gap-3">
        {channels.filter(c=>!existing.has(c)).map(channel=>{const target=selected.find(t=>t.channel===channel);return <div key={channel} className="flex flex-wrap items-center gap-3"><label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border px-4 py-2 has-[:checked]:border-primary has-[:checked]:bg-accent has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"><input type="checkbox" checked={!!target} onChange={e=>setSelected(v=>e.target.checked?[...v,{channel,format:CHANNEL_SELECTABLE_FORMATS[channel][0],date:task.date}]:v.filter(t=>t.channel!==channel))}/><span aria-hidden="true"><ChannelIcon channel={channel} size={24}/></span><span>{channelLabel(channel)}</span></label>{target&&<><label className="text-sm">形式 <select value={target.format} onChange={e=>setSelected(v=>v.map(t=>t.channel===channel?{...t,format:e.target.value as ContentFormat}:t))}>{CHANNEL_SELECTABLE_FORMATS[channel].map(f=><option key={f} value={f}>{FORMAT_LABELS[f]}</option>)}</select></label><label className="text-sm">计划日期<Input className="w-auto" type="date" value={target.date} onChange={e=>setSelected(v=>v.map(t=>t.channel===channel?{...t,date:e.target.value}:t))}/></label></>}</div>;})}
        </div>
        <Button disabled={!selected.length||busy||disabled} onClick={()=>void prepare()}>安排并生成所选渠道稿件</Button><p className="text-sm text-muted-foreground">生成后逐渠道核对文案和素材；审核通过，再进入发布准备。</p>
      </fieldset>}
      {message&&<p role="status">{message}</p>}{(error||loadError)&&<p role="alert" className="text-sm text-destructive">{error||loadError}</p>}
      {onOpenData&&state&&state.rows.reduce((count,row)=>count+row.records.length,0)>1&&<Button variant="outline" disabled={busy||!state} onClick={()=>onOpenData(task.id,state?.rows.flatMap(r=>r.records.map(v=>v.id))??[])}>到数据中心查看复盘</Button>}
    </div>}
  </details>;
}
