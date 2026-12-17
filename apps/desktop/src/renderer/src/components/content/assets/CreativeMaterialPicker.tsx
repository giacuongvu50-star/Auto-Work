import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import CreativeDocumentPicker from '../workspace/drafts/CreativeDocumentPicker';
import { useState } from 'react';
import type { Asset, CreativeKind } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { fileUrl } from '@/lib/fileUrl';

export default function CreativeMaterialPicker({ assets, selected, disabled, onSave, onUpload, documentConfig }: {
  assets: Asset[]; selected: string[]; disabled: boolean;
  onSave: (ids: string[], documentIds?: string[]) => Promise<void>;
  documentConfig?: {taskId:string;kind:CreativeKind;documents:Asset[];selected:string[]}; onUpload: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState('');
  const [pending, setPending] = useState<string[]>([]), [error, setError] = useState('');
  const [pendingDocuments,setPendingDocuments]=useState<string[]>([]),[pageAssets,setPageAssets]=useState<Asset[]>([]);
  const allAssets=[...assets,...pageAssets.filter(p=>!assets.some(a=>a.id===p.id))];
  const [busy, setBusy] = useState(false);
  async function apply(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); setOpen(false); }
    catch (e) { setError(e instanceof Error ? e.message : '关联失败，请重试。'); }
    finally { setBusy(false); }
  }
  const blocked = disabled || busy;
  const shown = assets.filter(a => !a.tags?.includes('document-page') && a.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-3" aria-label="本次创作素材">
    <div className="assisted-material-add"><Button variant="outline" disabled={blocked} onClick={() => { setPending(selected); setPendingDocuments(documentConfig?.selected??[]); setQuery(''); setError(''); setOpen(true); }}>从素材库选择</Button><small>关联图片、视频和文档；取消关联不会删除素材。</small></div>
    {error && <p role="alert">{error}</p>}
    {selected.length > 0 ? <ul className="space-y-2">{selected.map(id => <li key={id} className="flex items-center justify-between gap-3"><span>{allAssets.find(a => a.id === id)?.title ?? '素材已不可用，请取消关联'}</span><Button variant="ghost" disabled={blocked} aria-label={`取消关联：${allAssets.find(a => a.id === id)?.title ?? id}`} onClick={() => void apply(() => documentConfig?onSave(selected.filter(value => value !== id),documentConfig.selected):onSave(selected.filter(value => value !== id)))}>取消关联</Button></li>)}</ul> : <p className="text-sm text-muted-foreground">尚未关联素材，请从素材库选择，或在选择器中上传。</p>}
    {!!documentConfig?.selected.length&&<ul>{documentConfig.selected.map(id=><li key={id} className="flex items-center justify-between gap-3"><span>内容依据：{documentConfig.documents.find(a=>a.id===id)?.title??'文档已不可用'}</span><Button variant="ghost" disabled={blocked} onClick={()=>void apply(()=>onSave(selected,documentConfig.selected.filter(value=>value!==id)))}>取消内容引用</Button></li>)}</ul>}
    {open && <section className="rounded-xl border p-4 space-y-3" aria-label="素材库选择器">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3>选择本次创作素材 · 已选 {pending.length} 份</h3><Button variant="ghost" disabled={blocked} onClick={() => setOpen(false)}>取消</Button></div>
      {pending.length >= CREATIVE_MATERIAL_POOL_LIMIT && <p role="status">已达到素材池容量；可取消部分勾选后继续添加，不影响成品张数。</p>}
      <Input aria-label="搜索素材" placeholder="搜索素材标题" value={query} onChange={e => setQuery(e.target.value)} />
      <p className="text-sm text-muted-foreground">素材份数不代表成品张数，可多选供筛选、组合使用。每个任务最多关联 {CREATIVE_MATERIAL_POOL_LIMIT} 份图片、视频或文档页面。</p>
      <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">{shown.map(a => <label key={a.id} className="flex items-center gap-3 rounded-lg border p-3">
        <input type="checkbox" checked={pending.includes(a.id)} disabled={blocked || (!pending.includes(a.id) && pending.length >= CREATIVE_MATERIAL_POOL_LIMIT)} onChange={e => setPending(ids => e.target.checked ? [...ids, a.id] : ids.filter(id => id !== a.id))} />
        {a.type !== 'video' && a.filePath && <img src={fileUrl(a.filePath)} alt="" loading="lazy" className="h-14 w-14 rounded object-cover" />}
        <span className="min-w-0 break-words">{a.title}<small className="block text-muted-foreground">{a.type === 'video' ? '视频' : '图片'}</small></span>
      </label>)}</div>
      {!shown.length && <p>{query ? '没有匹配的素材，可换个关键词。' : '还没有可用的图片或视频，可以上传新素材。'}</p>}
      {documentConfig&&<CreativeDocumentPicker documents={documentConfig.documents} taskId={documentConfig.taskId} kind={documentConfig.kind} contentIds={pendingDocuments} onContentChange={setPendingDocuments} mediaIds={pending} onMediaChange={setPending} onPages={pages=>setPageAssets(old=>[...old.filter(a=>!pages.some(p=>p.id===a.id)),...pages])} disabled={blocked}/>}
      {pending.length>0&&<section aria-label="所选画面顺序"><h4>素材参考顺序</h4><p className="text-xs text-muted-foreground">用于方案编排参考，不代表一份素材生成一张成品。</p><ol>{pending.map((id,index)=><li key={id} className="flex items-center gap-2"><span>{index+1}. {allAssets.find(a=>a.id===id)?.title??'素材已不可用'}</span><Button size="sm" variant="ghost" disabled={blocked||index===0} aria-label={`上移画面 ${index+1}`} onClick={()=>setPending(ids=>{const next=[...ids];[next[index-1],next[index]]=[next[index],next[index-1]];return next;})}>上移</Button><Button size="sm" variant="ghost" disabled={blocked||index===pending.length-1} aria-label={`下移画面 ${index+1}`} onClick={()=>setPending(ids=>{const next=[...ids];[next[index+1],next[index]]=[next[index],next[index+1]];return next;})}>下移</Button></li>)}</ol></section>}
      <div className="flex flex-wrap gap-2"><Button disabled={blocked} onClick={() => void apply(() => documentConfig?onSave(pending,pendingDocuments):onSave(pending))}>确认关联</Button><Button variant="outline" disabled={blocked} onClick={() => void apply(onUpload)}>上传新素材</Button></div>
      <p className="text-xs text-muted-foreground">确认后保存所选关联。上传新素材会保留已有关联，并直接加入本次任务；尚未确认的勾选不保存。</p>
      {busy && <p role="status">正在保存素材关联…</p>}
    </section>}
  </section>;
}
