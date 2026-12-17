import { useEffect, useState } from 'react';
import type { GenerationBudget } from '../../../../../main/media/usage/generationBudget';
export default function GenerationBudgetControl({taskId,kind='image',expanded=false}:{taskId:string;kind?:'image'|'video';expanded?:boolean}) {
  const [value,setValue]=useState<GenerationBudget|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    let disposed=false;setValue(null);setError('');
    if(!window.gravity?.generationBudget)return;
    const load=()=>window.gravity.generationBudget.get(taskId).then(v=>{if(!disposed){setValue(v);setError('');}}).catch(()=>{if(!disposed)setError('暂时无法读取套餐任务上限；生成前会再次核对。');});
    void load();const timer=setInterval(()=>void load(),30000);
    return ()=>{disposed=true;clearInterval(timer);};
  },[taskId]);
  if(!window.gravity?.generationBudget)return null;
  return <details open={expanded||undefined} className="space-y-2 text-xs text-muted-foreground">
    <summary className="cursor-pointer">套餐任务上限{value ? ` · ${kind==='video'?'视频启动':'绘图'} ${value.used[kind]}/${value.limits[kind]} 次` : ''}</summary>
    <p>上限由管理员在套餐权益中统一配置，此处仅展示。暂时无法同步时使用已缓存额度；首次未同步使用默认额度。每次调用前重新核对。</p>
    {value && <dl className="space-y-2">{(['image','repair'] as const).map(kind=><div key={kind} className="flex items-center justify-between gap-3"><dt>{({image:'绘图请求',repair:'其中自动修复',video:'视频生成启动'} as const)[kind]}</dt><dd>已用 {value.used[kind]} / {value.limits[kind]} 次</dd></div>)}</dl>}
    <p>按任务累计，切换方案、重做和重启不清零。失败或结果未知的请求也计入；修复同时计入绘图次数。每日图片额度另按套餐计算；视频按成功制作阶段计数。</p>
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </details>;
}
