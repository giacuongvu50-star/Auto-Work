import { useId, useState } from 'react';
import type { AdapterRecovery as RecoveryInput, PublishJob } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function AdapterRecovery({job,onDone,initialOpen=false}:{job:PublishJob;onDone:()=>void;initialOpen?:boolean}) {
  const inputId=useId();
  const [open,setOpen]=useState(initialOpen),[outcome,setOutcome]=useState<RecoveryInput['outcome']>('published');
  const [url,setUrl]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function submit() {
    if(!confirmed||busy)return;
    setBusy(true);setError('');
    try {
      await window.gravity.publish.recoverAdapter(job.id,{outcome,confirmed:true,...(outcome==='published'?{url:url.trim()}:{})});
      onDone();setOpen(false);
    } catch(e) {setError(e instanceof Error?e.message:'核对结果未能保存，请检查网络后重试');}
    finally {setBusy(false);}
  }
  if(!open)return <Button size="sm" variant="outline" onClick={()=>setOpen(true)}>核对发布结果</Button>;
  return <div className="max-w-lg space-y-3 whitespace-normal py-2 text-sm" aria-label="人工核对发布结果">
    <p>请先查看该账号的作品列表。已发布或正在审核的作品应补录链接，不能再次提交。</p>
    <fieldset disabled={busy} className="space-y-2">
      <legend className="sr-only">平台核对结果</legend>
      <label className="flex items-start gap-2"><input type="radio" name={inputId} checked={outcome==='published'} onChange={()=>{setOutcome('published');setConfirmed(false);setError('');}}/>已发布或正在审核，补录作品链接</label>
      <label className="flex items-start gap-2"><input type="radio" name={inputId} checked={outcome==='not_published'} onChange={()=>{setOutcome('not_published');setConfirmed(false);setError('');}}/>确认未发布，重新排队</label>
      {outcome==='published'&&<div className="space-y-1"><label htmlFor={inputId}>作品链接</label><Input id={inputId} type="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="粘贴当前渠道的完整作品链接" maxLength={4096}/></div>}
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{outcome==='published'?'我已核对账号和作品，确认此链接对应本次发布':'我已核对该账号，确认作品既未发布、也未在审核中；重新排队将再次提交'}</label>
    </fieldset>
    {error&&<p role="alert" className="break-words text-foreground">未能保存：{error}</p>}
    <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy||!confirmed||(outcome==='published'&&!url.trim())} onClick={()=>void submit()}>{busy?'正在保存…':outcome==='published'?'保存发布记录':'确认未发布，重新排队'}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>setOpen(false)}>暂不处理</Button></div>
  </div>;
}
