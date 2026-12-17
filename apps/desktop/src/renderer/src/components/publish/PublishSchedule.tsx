import { useId, useState } from 'react';
import { validatePublishTime } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function readSchedule(value: string | null): number | undefined {
  if (value === null) return undefined;
  const at = value ? new Date(value).getTime() : NaN;
  validatePublishTime(at);
  return at;
}
export function localDateTime(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
export function PublishSchedule({value,onChange,disabled=false,scheduledOnly=false}: {value:string|null;onChange:(value:string|null)=>void;disabled?:boolean;scheduledOnly?:boolean}) {
  const id=useId();
  let error='';
  if(value!==null&&value)try{readSchedule(value);}catch(e){error=(e as Error).message;}
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="mb-2 text-sm font-medium">发布时间</legend>
    {!scheduledOnly && <div className="flex flex-wrap gap-4 text-sm">
      <label className="flex items-center gap-2"><input type="radio" name={id} checked={value===null} onChange={()=>onChange(null)}/>立即排队</label>
      <label className="flex items-center gap-2"><input type="radio" name={id} checked={value!==null} onChange={()=>onChange(localDateTime(Date.now()+3600000))}/>定时发布</label>
    </div>}
    {value!==null && <><label htmlFor={id} className="block text-xs text-muted-foreground">日期与时间 · {Intl.DateTimeFormat().resolvedOptions().timeZone}</label><Input id={id} type="datetime-local" value={value} min={localDateTime(Date.now()+60000)} aria-invalid={!!error} onChange={e=>onChange(e.target.value)}/>{error?<p role="alert" className="text-xs text-destructive">{error}</p>:value&&<p className="text-xs text-muted-foreground">预计 {new Date(value).toLocaleString('zh-CN')} 开始发布</p>}</>}
    <p className="text-xs text-muted-foreground">到点开始排队执行，并非平台上线时间。请保持电脑唤醒、Gravity 运行，浏览器与插件在线；需要验证时会暂停等待处理。</p>
  </fieldset>;
}
export function ScheduleActions({id,at,onChanged}: {id:string;at:number;onChanged:()=>Promise<void>}) {
  const [editing,setEditing]=useState(false),[cancelling,setCancelling]=useState(false),[busy,setBusy]=useState(false);
  const [value,setValue]=useState<string|null>(localDateTime(at)),[error,setError]=useState('');
  async function save(cancel=false){setBusy(true);setError('');try{const time=cancel?null:readSchedule(value);if(time===undefined)throw new Error('请选择发布时间');await window.gravity.publish.changeSchedule(id,time);setEditing(false);setCancelling(false);await onChanged();}catch(e){setError(e instanceof Error?e.message:'更新排期失败');}finally{setBusy(false);}}
  return <div className="mt-2 space-y-2">
    {!editing&&!cancelling&&<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={()=>{setValue(localDateTime(Math.max(at,Date.now()+3600000)));setEditing(true);}}>修改时间</Button><Button size="sm" variant="ghost" onClick={()=>setCancelling(true)}>取消排期</Button></div>}
    {editing&&<><PublishSchedule scheduledOnly value={value} onChange={setValue} disabled={busy}/><div className="flex gap-2"><Button size="sm" disabled={busy||!value} onClick={()=>void save()}>保存时间</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>setEditing(false)}>返回</Button></div></>}
    {cancelling&&<><p className="text-xs">取消后不会自动发布，任务内容与素材仍保留。</p><div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>void save(true)}>确认取消排期</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>setCancelling(false)}>保留排期</Button></div></>}
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}
