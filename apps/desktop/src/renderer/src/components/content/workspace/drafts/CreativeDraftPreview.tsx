import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import CreativeImageGallery from '../../images/CreativeImageGallery';
import './creative-draft-preview.css';

export default function CreativeDraftPreview({taskId,draftId,title}:{taskId:string;draftId:string;title:string}) {
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState<{key:string;filePath?:string;filePaths?:string[];error?:string}>();
  const key=JSON.stringify([taskId,draftId,attempt]);
  const current=result?.key===key?result:undefined;
  useEffect(()=>{
    let active=true;
    Promise.resolve().then(()=>window.gravity.creative.preview(taskId,draftId)).then(value=>{
      if(active)setResult({key,filePath:value.filePath,filePaths:value.filePaths});
    }).catch(error=>{if(active)setResult({key,error:error instanceof Error?error.message:String(error)});});
    return()=>{active=false;};
  },[taskId,draftId,key]);
  return <section className="creative-draft-preview" aria-label="制作前排版预览">
    <header><h4>先看看排版效果</h4><p>标题、截图取景和文字位置按正式制作方式展示。点击图片可放大检查。</p></header>
    {!current&&<div className="creative-draft-preview-loading" role="status">正在排版预览…</div>}
    {current?.error&&<div className="creative-draft-preview-error"><p role="alert">{current.error}</p><Button variant="outline" onClick={()=>setAttempt(v=>v+1)}>重新加载预览</Button></div>}
    {current?.filePath&&<CreativeImageGallery files={current.filePaths??[current.filePath]} title={title+' · 制作前排版预览'} onUnavailable={()=>setResult({key,error:'预览图片无法读取，请重新加载预览。'})}/>}
    <small>本地排版预览 · 不消耗模型额度 · 尚未保存为成品</small>
  </section>;
}
