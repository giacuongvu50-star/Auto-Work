import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import { useState } from 'react';
import type { Asset, CreativeKind } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/fileUrl';

export default function CreativeDocumentPicker({documents,taskId,kind,contentIds,onContentChange,mediaIds,onMediaChange,onPages,disabled}:{
 documents:Asset[];taskId:string;kind:CreativeKind;contentIds:string[];onContentChange:(ids:string[])=>void;
 mediaIds:string[];onMediaChange:(ids:string[])=>void;onPages:(pages:Asset[])=>void;disabled:boolean;
}){
 const [pages,setPages]=useState<Record<string,Asset[]>>({}),[busy,setBusy]=useState(''),[error,setError]=useState('');
 async function preview(id:string){setBusy(id);setError('');try{
   const result=await window.gravity.creative.documentPages(taskId,kind,id);setPages(old=>({...old,[id]:result}));onPages(result);
 }catch(e){setError(e instanceof Error?e.message:'页面预览失败，请重试');}finally{setBusy('');}}
 return <section className="space-y-3" aria-label="文档用途">
  <h4>文档：参考内容或使用页面画面</h4>
  <p className="text-xs text-muted-foreground">文档内容用于组织文案；实际制作仍需选择图片、视频或文档页面。最多引用 4 份文档，页面与图片、视频共同计入素材池，最多 {CREATIVE_MATERIAL_POOL_LIMIT} 份，与成品张数无关。</p>
  {error&&<p role="alert">{error}</p>}
  {documents.map(doc=><article key={doc.id} className="rounded-lg border p-3 space-y-2">
   <strong>{doc.title}</strong>
   <div className="flex flex-wrap items-center gap-3"><label><input type="checkbox" checked={contentIds.includes(doc.id)} disabled={disabled||!!busy||!doc.body?.trim()||(!contentIds.includes(doc.id)&&contentIds.length>=4)} onChange={e=>onContentChange(e.target.checked?[...contentIds,doc.id]:contentIds.filter(id=>id!==doc.id))}/> 参考内容</label>
    {doc.filePath&&/\.(pptx|pdf)$/i.test(doc.filePath)&&<Button variant="outline" disabled={disabled||!!busy} onClick={()=>void preview(doc.id)}>{busy===doc.id?'正在生成页面预览…':pages[doc.id]?'重新读取页面':'使用页面画面'}</Button>}
   </div>
   {doc.tags?.filter(tag=>!['导入文档','PPTX','DOCX','PDF','TXT','MD'].includes(tag)).map((tag,i)=><p key={i} className="text-xs text-muted-foreground">{tag}</p>)}
   {doc.body?<details><summary>查看已提取文字</summary><p className="max-h-48 overflow-auto whitespace-pre-wrap text-sm">{doc.body.slice(0,12000)}</p>{doc.body.length>12000&&<p>本次引用前 12,000 字。</p>}</details>:<p>未提取到文字，不能用于内容引用；可尝试页面画面。</p>}
   {pages[doc.id]&&<><p className="text-xs text-muted-foreground">原稿静态页面，字体可能被替换，不包含动画。请核对后勾选；确认关联后生效。</p><div className="grid max-h-96 grid-cols-2 gap-3 overflow-auto">{pages[doc.id].map((page,i)=><label key={page.id} className="rounded border p-2">
    <img src={fileUrl(page.filePath!)} alt={`${doc.title} 第 ${i+1} 页预览`} loading="lazy" className="w-full object-contain"/>
    <input type="checkbox" aria-label={`选择 ${doc.title} 第 ${i+1} 页`} checked={mediaIds.includes(page.id)} disabled={disabled||(!mediaIds.includes(page.id)&&mediaIds.length>=CREATIVE_MATERIAL_POOL_LIMIT)} onChange={e=>onMediaChange(e.target.checked?[...mediaIds,page.id]:mediaIds.filter(id=>id!==page.id))}/> 第 {i+1} 页
   </label>)}</div></>}
  </article>)}
  {busy&&<p role="status">正在读取原文档画面，请稍候…</p>}
  {!documents.length&&<p>素材库还没有文档，请先在素材库导入 PPTX、PDF 或其他文档。</p>}
 </section>;
}
