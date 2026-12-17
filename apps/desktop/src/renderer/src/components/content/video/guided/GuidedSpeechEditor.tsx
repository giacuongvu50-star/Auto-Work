import { useState } from 'react';
import type { GuidedSpeechInput } from '@gravity/core';
import type { GuidedVideoPlan } from '../../../../../../main/media/video/guidedVideo';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Check, MessageCircle } from 'lucide-react';

export default function GuidedSpeechEditor({plan,shot,input,disabled,error,onChange,onDraft,onConfirm}: {
  plan:GuidedVideoPlan;shot:number;input?:GuidedSpeechInput;disabled:boolean;error:string;
  onChange:(input:GuidedSpeechInput)=>void;
  onDraft:(input:GuidedSpeechInput)=>Promise<void>;
  onConfirm:(draftId:string|null,text:string|null)=>Promise<void>;
}) {
  const state=plan.speechStates?.[shot],line=plan.outline.shots[shot];
  const confirmed=plan.speechConfirmed?.includes(shot);
  const [open,setOpen]=useState(!!line.speechRequested||state?.status==='draft');
  const [working,setWorking]=useState<'draft'|'confirm'|null>(null);
  const value:GuidedSpeechInput=input??{idea:state?.brief.idea??'',tone:state?.brief.tone??'casual',kind:state?.brief.kind??'dialogue',text:state?.text??''};
  const sameBrief=!!state&&state.brief.idea===value.idea.trim()&&state.brief.kind===value.kind&&state.brief.tone===value.tone;
  const change=(update:Partial<GuidedSpeechInput>)=>onChange({...value,...update});
  async function draft(){setWorking('draft');try{await onDraft(value);}finally{setWorking(null);}}
  async function confirm(text:string|null){setWorking('confirm');try{await onConfirm(state?.id??null,text);}finally{setWorking(null);}}
  return <section className="guided-video-speech" aria-label="一起想台词">
    <h4><MessageCircle size={18} aria-hidden="true"/>这镜想说点什么？</h4>
    {line.speech&&<><p>{line.speech.text}</p><p className="guided-video-note">{confirmed?'已确认台词 · 声音待制作':'旧稿台词，尚未与你确认想法'}</p></>}
    {!line.speech&&!open&&<p className="guided-video-note">{confirmed?'已确认：本镜不说话。':'本镜未安排台词。'}</p>}
    {!open ? <Button variant="outline" disabled={disabled} onClick={()=>setOpen(true)}>{confirmed?'再聊聊这句':'聊聊这镜的台词'}</Button> : <>
      <label htmlFor={`speech-idea-${shot}`}>这句想表达什么？</label>
      <div className="guided-video-actions">
        <Button variant="outline" disabled={disabled} onClick={()=>change({idea:'只交代这个镜头里正在做的事，不补充时间、目的地或心情。'})}>只说正在做的事</Button>
        <Button variant="ghost" disabled={disabled} onClick={()=>void confirm(null)}>这镜不说话</Button>
      </div>
      <Textarea id={`speech-idea-${shot}`} rows={2} maxLength={2000} disabled={disabled} value={value.idea} onChange={e=>change({idea:e.target.value})} placeholder="说说你想表达的意思，也可以写自己的原句。没确定的背景不用补。"/>
      <div className="guided-video-feedback-options" role="group" aria-label="说话的感觉">{([['casual','随口聊聊'],['light','轻松一点'],['plain','平实简短']] as const).map(([tone,label])=><Button key={tone} variant="outline" aria-pressed={value.tone===tone} disabled={disabled} onClick={()=>change({tone})}>{label}</Button>)}</div>
      <div className="guided-video-feedback-options" role="group" aria-label="台词形式">{([['dialogue','人物说出来'],['voiceover','画外旁白']] as const).map(([kind,label])=><Button key={kind} variant="outline" aria-pressed={value.kind===kind} disabled={disabled} onClick={()=>change({kind})}>{label}</Button>)}</div>
      <Button disabled={disabled||!value.idea.trim()} loading={working==='draft'} onClick={()=>void draft()}>{working==='draft'?'正在想两种说法…':state?'按这个意思再改改':'按这个意思拟两句'}</Button>
      {state&&(state.options.length>0||!!state.text)&&<>
        <p className="guided-video-note">选一句，再改成你说话的样子。</p>
        {!sameBrief&&<p role="status">想法已修改，先按新想法拟台词。</p>}
        <div className="guided-speech-options" role="group" aria-label="台词候选">{state.options.map((text,index)=><button type="button" key={index} disabled={disabled||!sameBrief} aria-pressed={value.text===text} onClick={()=>change({text})}><span>说法 {index+1}</span><span>{text}</span>{value.text===text&&<Check size={18} aria-hidden="true"/>}</button>)}</div>
        <label htmlFor={`speech-text-${shot}`}>台词（可以直接改）</label><Textarea id={`speech-text-${shot}`} rows={2} maxLength={500} value={value.text} disabled={disabled||!sameBrief} onChange={e=>change({text:e.target.value})}/>
        {value.text.length>30&&<p className="guided-video-note">这句可能超过6秒，可以再短一些。</p>}
        <Button disabled={disabled||!sameBrief||!value.text.trim()} loading={working==='confirm'} onClick={()=>void confirm(value.text)}>{working==='confirm'?'正在保存…':'就用这句'}</Button>
        {state.status==='confirmed'&&state.text===value.text&&sameBrief&&<p role="status">已写入本镜脚本 · 声音尚未制作</p>}
      </>}
      {state?.status==='confirmed'&&!state.text&&<p role="status">已确认：本镜不说话。</p>}
      {error&&<p role="alert">{error}</p>}
      <p className="guided-video-note">确认后才写进脚本，不会启动视频或声音制作。</p>
      <Button variant="ghost" disabled={disabled} onClick={()=>setOpen(false)}>收起台词讨论</Button>
    </>}
  </section>;
}
