import TextComparison from "./TextComparison";
import { useEffect, useState } from 'react';
import type { CopyRevision } from '../../../../main/analytics/growth/contentHistory';
import { Button } from '@/components/ui/button';
export default function CopyHistory({contentId,variantId,revision,onRestore}:{contentId:string;variantId:string;revision:string;onRestore:(copy:CopyRevision)=>void}) {
 const [comparing,setComparing]=useState('');
 const [rows,setRows]=useState<CopyRevision[]>([]),[error,setError]=useState('');
 useEffect(()=>{let disposed=false;setRows([]);setError('');void window.gravity.content.history?.(contentId).then(next=>{if(!disposed)setRows(next.filter(row=>row.variantId===variantId||row.reason==='regenerate'&&row.contentId!==contentId));}).catch(()=>{if(!disposed)setError('历史版本暂时无法读取，请稍后重新打开任务。');});return()=>{disposed=true;};},[contentId,variantId,revision]);
 const previous=rows.find(row=>row.id===comparing);
 let current='';try{const [title,body,tags]=JSON.parse(revision);current=[title,body,Array.isArray(tags)?tags.join(' '):''].join('\n\n');}catch{}
 return <details className="rounded-lg border border-border p-3"><summary className="cursor-pointer text-sm">文案历史{rows.length?` · ${rows.length} 版`:''}</summary>
  <p className="my-2 text-xs text-muted-foreground">本机记录在编辑器保存及点击重新生成前的文案，每个方案保留最近 20 版。恢复只载入标题、正文和话题，核对保存后生效；配图和已投稿内容不变。</p>
  {error&&<p role="alert">{error}</p>}
  {!rows.length&&!error&&<p className="text-sm text-muted-foreground">还没有历史版本。下一次保存修改时，会保留当前文案。</p>}
  {!!rows.length&&<label className="block text-sm">对比历史与当前文案<select aria-label="选择对比文案" value={comparing} onChange={e=>setComparing(e.target.value)} className="my-2 w-full rounded border border-input bg-background p-2"><option value="">选择一个历史版本</option>{rows.map(row=><option key={row.id} value={row.id}>{new Date(row.savedAt).toLocaleString('zh-CN')} · {row.title}</option>)}</select></label>}
  {previous&&<TextComparison left={[previous.title,previous.body,previous.hashtags.join(' ')].join('\n\n')} right={current}/>}
  {rows.map(row=><details key={row.id} className="border-t border-border py-2"><summary className="cursor-pointer text-sm">{new Date(row.savedAt).toLocaleString('zh-CN')} · {row.reason==='regenerate'?'重新生成前 · ':''}{row.title}</summary><p className="my-2 whitespace-pre-wrap text-sm">{row.body}</p><p className="text-xs text-muted-foreground">{row.hashtags.join(' ')}</p><Button size="sm" variant="outline" onClick={()=>onRestore(row)}>以此版本继续编辑</Button></details>)}
 </details>;
}
