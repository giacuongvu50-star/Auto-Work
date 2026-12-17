import {useState,type ReactNode} from 'react';
import type {ProductionPreparationView,ProductionBrief} from '@gravity/core';
import {Button} from '@/components/ui/button';
import SpeechRewriteOptions from './SpeechRewriteOptions';
import {Textarea} from '@/components/ui/textarea';
function SpeechIdentityDetails({initiallyOpen,children}:{initiallyOpen:boolean;children:ReactNode}){
 const [open,setOpen]=useState(initiallyOpen);
 return <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}><summary>说话人及类型</summary>{children}</details>;
}
export default function ProductionSpeechEditor({taskId,preparation,disabled,onDirty,onConfirm}:{taskId:string;preparation:ProductionPreparationView;disabled:boolean;onDirty:()=>void;onConfirm:(speech:ProductionBrief['confirmedSpeech'])=>void}){
 const initial=preparation.script?.speechDrafts?.length?preparation.script.speechDrafts:preparation.brief.confirmedSpeech??[];
 const [lines,setLines]=useState<ProductionBrief['confirmedSpeech']>(()=>preparation.script!.shots.flatMap((_,shot)=>{const found=initial.filter(s=>s.shot===shot);return found.length?found:[{shot,kind:'voiceover' as const,speaker:'旁白',text:''}];}));
 const [edited,setEdited]=useState(false);
 const [editing,setEditing]=useState<number|null>(null);
 const pending=!!preparation.script?.speechDrafts?.length;
 const update=(index:number,patch:Partial<ProductionBrief['confirmedSpeech'][number]>)=>{setLines(rows=>rows.map((row,i)=>i===index?{...row,...patch}:row));setEdited(true);onDirty();};
 const chosen=lines.filter(s=>s.text.trim()).map(s=>({...s,text:s.text.trim(),speaker:s.speaker.trim(),...(s.listener!==undefined?{listener:s.listener.trim()||undefined}:{})}));
 return <section className="production-speech-editor" aria-label="分镜台词">
  <h4>{pending?'确认分镜台词':'分镜台词'}</h4>
  <p>{pending?'以下是按项目要求拟写的草稿。可修改或清空，再确认用于视频。':preparation.brief.confirmedSpeech?.length?'已保存的台词会按下列镜头和顺序用于视频生成。':'没有台词的镜头不会生成对白或旁白。需要时可展开添加。'}</p>
  {preparation.script!.shots.map((shot,shotIndex)=>{
    const shotLines=lines.map((line,index)=>({line,index})).filter(({line})=>line.shot===shotIndex);
    const hasSpeech=shotLines.some(({line})=>line.text.trim());
    return <section className="speech-shot" key={shot.id} aria-label={`第${shotIndex+1}镜台词`}>
     <div className="speech-shot-heading"><strong>第 {shotIndex+1} 镜 · {shot.start}–{shot.end} 秒</strong><Button variant="ghost" disabled={disabled} aria-expanded={editing===shotIndex} onClick={()=>setEditing(editing===shotIndex?null:shotIndex)}>{editing===shotIndex?'收起编辑':hasSpeech?'修改台词':'添加台词'}</Button></div>
     {editing!==shotIndex?<div className="speech-shot-reading">{hasSpeech?shotLines.filter(({line})=>line.text.trim()).map(({line,index})=><p key={index}><strong>{line.speaker||'待填写说话人'}{line.kind==='voiceover'?'（旁白）':''}{line.listener?' → '+line.listener:''}：</strong>{line.text}{line.delivery&&<small> · {line.delivery}</small>}</p>):<p>本镜无台词</p>}</div>:<fieldset disabled={disabled}>
      <legend className="sr-only">第 {shotIndex+1} 镜编辑台词</legend>
      {shotLines.map(({line,index},order)=>{
        const label=`第${shotIndex+1}镜${order?`第${order+1}句`:''}`;
        return <div className="production-speech-line" key={index}>
         <label>{line.speaker||'待填写说话人'} · 第 {order+1} 句<Textarea aria-label={`${label}台词原文`} value={line.text} maxLength={500} onChange={e=>update(index,{text:e.target.value})} placeholder="留空表示不使用这一句。"/></label>
         <label>演法<Textarea aria-label={`${label}演法`} maxLength={240} value={line.delivery??''} onChange={e=>update(index,{delivery:e.target.value||undefined})}/></label>
         <SpeechRewriteOptions taskId={taskId} preparationId={preparation.id} shot={shotIndex} kind={line.kind} speaker={line.speaker} listener={line.listener} text={line.text} disabled={disabled} onApply={text=>update(index,{text})}/>
         <SpeechIdentityDetails initiallyOpen={!line.speaker}>
          <label>说话人<input aria-label={`${label}说话人`} maxLength={60} value={line.speaker} onChange={e=>update(index,{speaker:e.target.value})}/></label>
          <label>听者<input aria-label={`${label}听者`} maxLength={80} value={line.listener??''} onChange={e=>update(index,{listener:e.target.value||undefined})}/></label>
          <label>类型<select aria-label={`${label}台词类型`} value={line.kind} onChange={e=>update(index,{kind:e.target.value as 'dialogue'|'voiceover'})}><option value="voiceover">画外旁白</option><option value="dialogue">人物对白</option></select></label>
         </SpeechIdentityDetails>
        </div>;
      })}
      <Button variant="outline" disabled={disabled||lines.length>=60} onClick={()=>{setLines(rows=>[...rows,{shot:shotIndex,kind:'dialogue',speaker:shotLines.at(-1)?.line.speaker||'',text:''}]);setEdited(true);onDirty();}}>第 {shotIndex+1} 镜添加一句</Button>
     </fieldset>}
    </section>;
   })}
   <p>确认后统一核对分镜与说话时长，不会立即生成视频。</p>
   {(pending||edited)&&<Button disabled={disabled||chosen.some(s=>!s.speaker)} onClick={()=>onConfirm(chosen)}>{chosen.length?'确认全部台词并继续':'确认全片无台词并更新分镜'}</Button>}
 </section>;
}
