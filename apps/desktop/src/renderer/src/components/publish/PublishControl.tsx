import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
export default function PublishControl() {
  const [paused,setPaused]=useState<boolean|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[confirm,setConfirm]=useState(false);
  useEffect(()=>{let disposed=false;if(!window.gravity?.publish.control)return;
    const load=()=>window.gravity.publish.control().then(s=>{if(!disposed)setPaused(s.paused);}).catch(()=>{if(!disposed)setMessage('无法读取发布开关，请稍后重试。');});
    void load(); const timer=setInterval(()=>void load(),3000);return()=>{disposed=true;clearInterval(timer);};
  },[]);
  if(!window.gravity?.publish.control)return null;
  const change=async(next:boolean)=>{setBusy(true);setMessage('');try{const s=await window.gravity.publish.setPaused(next);setPaused(s.paused);setMessage(s.message);setConfirm(false);}catch(e){setMessage(e instanceof Error?e.message:'发布开关更新失败');}finally{setBusy(false);}};
  return <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4" aria-label="发布总开关">
    <div className="space-y-1 text-sm"><strong>{paused===null?'正在读取发布状态':paused?'本机发布已暂停':'本机发布可执行'}</strong><p className="text-xs text-muted-foreground">适用于本机所有工作空间和渠道。暂停后保留排队内容；已提交或在途的平台操作仍需核对。</p>{message&&<p role="status" className="text-xs">{message}</p>}{confirm&&<p>恢复后，到期的排队任务会继续。请先核对台账中的账号、作品和计划时间。</p>}</div>
    {confirm?<div className="flex gap-2"><Button disabled={busy} onClick={()=>void change(false)}>确认恢复排队发布</Button><Button variant="ghost" disabled={busy} onClick={()=>setConfirm(false)}>保持暂停</Button></div>:<Button variant="outline" disabled={busy||paused===null} onClick={()=>paused?setConfirm(true):void change(true)}>{busy?'正在处理…':paused?'恢复发布…':'暂停本机全部发布'}</Button>}
  </section>;
}
