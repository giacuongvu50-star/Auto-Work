import { useState } from 'react';
import type { MediaJob } from './useMediaJobs';
import { Button } from '@/components/ui/button';
import GeneratedImagePreview from '../images/GeneratedImagePreview';
import OpenInPlayer from './OpenInPlayer';
export default function MediaJobHistory({jobs,disabled,onRestore,onUseMedia}:{jobs:MediaJob[];disabled:boolean;onRestore?:(job:MediaJob)=>void;onUseMedia?:(paths:string[],kind:'image'|'video')=>void}) {
 const [compareId,setCompareId]=useState('');
 const [selected,setSelected]=useState(''),[open,setOpen]=useState(false);
 const versions=[...jobs].reverse();
 const job=versions.find(item=>item.id===selected)??versions[0];
 if(!job)return <details className="rounded-lg border border-border p-3"><summary className="cursor-pointer text-sm">制作历史</summary><p className="mt-2 text-xs text-muted-foreground">新生成的批次会保留描述与结果，之后可恢复或选用旧版本。此前已有素材仍可在发布页选择。</p></details>;
 const compared=versions.find(item=>item.id===compareId && item.id!==job.id);
 const finished=job.pages.filter(page=>page.state==='succeeded'&&page.result?.filePath&&!page.result.placeholder);
 const usable=finished.filter(page=>!(page.input.presenter as {preview?:boolean}|undefined)?.preview);
 const labels:Record<string,string>={queued:'待执行',running:'制作中',succeeded:'已完成',partial:'部分完成',failed:'未完成',paused:'已暂停',interrupted:'中断待核对',cancelled:'已结束'};
 return <details className="rounded-lg border border-border p-3" onToggle={event=>setOpen(event.currentTarget.open)}><summary className="cursor-pointer text-sm">制作历史 · {versions.length} 批</summary>
  {open&&<div className="mt-3 space-y-3">
   <label className="block text-sm">查看批次<select aria-label="历史生成批次" className="mt-1 w-full rounded border border-input bg-background p-2" value={job.id} onChange={e=>setSelected(e.target.value)}>{versions.map((item,index)=><option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString('zh-CN')} · {labels[item.state]}{index===0?' · 最新':''}</option>)}</select></label>
   {versions.length>1&&<label className="block text-sm">并排对比<select aria-label="对比生成批次" className="mt-1 w-full rounded border border-input bg-background p-2" value={compared?.id??''} onChange={e=>setCompareId(e.target.value)}><option value="">选择另一批</option>{versions.filter(item=>item.id!==job.id).map(item=><option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString('zh-CN')} · {labels[item.state]}</option>)}</select></label>}
   {compared&&<div className="grid gap-4 md:grid-cols-2" aria-label="素材版本对比">{[job,compared].map((item,index)=><section key={item.id} className="min-w-0 space-y-2"><h4 className="text-sm font-medium">{index===0?'左侧':'右侧'} · {new Date(item.createdAt).toLocaleString('zh-CN')}</h4>{item.pages.map(page=><div key={page.index} className="space-y-1"><p className="text-xs">第 {page.index+1} 张</p>{page.result?.filePath&&!page.result.placeholder?(item.kind==='image'?<GeneratedImagePreview key={page.result.filePath} filePath={page.result.filePath} title={`${index===0?'左侧':'右侧'}第 ${page.index+1} 张`}/>:<OpenInPlayer filePath={page.result.filePath}/>):<p className="text-xs text-muted-foreground">此页没有可用结果</p>}<p className="whitespace-pre-wrap text-xs text-muted-foreground">{String(page.input.prompt??page.input.script??'')}</p></div>)}{onUseMedia&&<Button size="sm" variant="outline" disabled={disabled||!item.pages.some(p=>p.state==='succeeded'&&p.result?.filePath&&!p.result.placeholder&&!(p.input.presenter as {preview?:boolean}|undefined)?.preview)} onClick={()=>onUseMedia(item.pages.filter(p=>p.state==='succeeded'&&p.result?.filePath&&!p.result.placeholder&&!(p.input.presenter as {preview?:boolean}|undefined)?.preview).sort((a,b)=>a.index-b.index).map(p=>p.result!.filePath!),item.kind==='image'?'image':'video')}>使用{index===0?'左侧':'右侧'}这批素材准备发布</Button>}</section>)}</div>}
   <p className="text-xs text-muted-foreground">查看历史不会覆盖当前描述；重做仅替换所选页面，旧成果仍可使用。</p>
   {job.pages.map(page=><details key={page.index} className="border-t border-border pt-2"><summary className="cursor-pointer text-sm">第 {page.index+1} 项 · {page.state==='succeeded'?'已保存':page.state==='running'?'制作中':'未完成'}</summary>
    <p className="my-2 whitespace-pre-wrap text-xs text-muted-foreground">{String(page.input.prompt??page.input.script??'')}</p>
    {page.result?.filePath&&!page.result.placeholder&&(job.kind==='image'?<GeneratedImagePreview filePath={page.result.filePath} title={`历史第 ${page.index+1} 张`}/>:<OpenInPlayer filePath={page.result.filePath}/>)}
    {page.result?.error&&<p className="text-xs">{page.result.error}</p>}
   </details>)}
   <div className="flex flex-wrap gap-2">{onRestore&&<Button size="sm" variant="outline" disabled={disabled} onClick={()=>onRestore(job)}>恢复这批画面描述</Button>}
    {onUseMedia&&usable.length>0&&<Button size="sm" variant="outline" disabled={disabled} onClick={()=>onUseMedia(usable.sort((a,b)=>a.index-b.index).map(page=>page.result!.filePath!),job.kind==='image'?'image':'video')}>使用这批已完成素材准备发布</Button>}
   </div>
  </div>}
 </details>;
}
