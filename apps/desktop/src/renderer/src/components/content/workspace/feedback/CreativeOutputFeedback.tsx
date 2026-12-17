import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Check, SlidersHorizontal } from 'lucide-react';
import { creativeFeedbackIssues, creativeFeedbackNote, type CreativeKind } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import './creative-output-feedback.css';

export default function CreativeOutputFeedback({kind,disabled,hasVoice=true,onSubmit}:{kind:CreativeKind;disabled:boolean;hasVoice?:boolean;onSubmit:(note:string)=>Promise<void>}) {
 const [issueId,setIssueId]=useState(''),[goalId,setGoalId]=useState(''),[detail,setDetail]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[submitted,setSubmitted]=useState(false);
 const lock=useRef(false),heading=useRef<HTMLHeadingElement>(null),id=useId();
 const issues=creativeFeedbackIssues(kind).filter(i=>i.id!=='voice'||hasVoice),issue=issues.find(i=>i.id===issueId),goal=issue?.goals.find(g=>g.id===goalId);
 const ready=!!issue&&(!issue.goals.length||!!goal)&&(!(goal?.needsDetail||!issue.goals.length)||!!detail.trim());
 const blocked=disabled||busy;
 useEffect(()=>{if(issueId)heading.current?.focus({preventScroll:true});},[issueId]);
 function chooseIssue(value:string){setIssueId(value);setGoalId('');setError('');}
 async function submit(){
  if(lock.current||disabled)return;
  lock.current=true;setBusy(true);setError('');
  try{await onSubmit(creativeFeedbackNote(kind,issueId,goalId,detail));setSubmitted(true);}
  catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{lock.current=false;setBusy(false);}
 }
 return <section className="creative-output-feedback" aria-labelledby={id+'-title'}>
  <div className="creative-feedback-title"><SlidersHorizontal size={20} aria-hidden="true"/><h3 id={id+'-title'}>调整效果</h3></div>
  {submitted?<div role="status"><h4>修改意见已保存</h4><p>正在准备修改方案。当前成品会保留，方案确认后再制作。</p></div>:<>
   {!issue?<><p>哪里最影响你的感觉？先选一个，我们一步步改。</p><div className="creative-feedback-choices" aria-label="最想调整的问题">{issues.map(i=><Button key={i.id} variant="outline" disabled={blocked} onClick={()=>chooseIssue(i.id)}>{i.label}</Button>)}</div></>:<>
    <Button variant="ghost" className="creative-feedback-back" disabled={blocked} onClick={()=>chooseIssue('')}><ArrowLeft size={16} aria-hidden="true"/>换个问题</Button>
    <small>你想调整：{issue.label}</small><h4 ref={heading} tabIndex={-1}>{issue.question}</h4>
    {!!issue.goals.length&&<div className="creative-feedback-goals" aria-label="想要的效果">{issue.goals.map(g=><button type="button" key={g.id} disabled={blocked} aria-pressed={g.id===goalId} onClick={()=>{setGoalId(g.id);setError('');}}><span>{g.label}</span>{g.id===goalId&&<Check size={18} aria-hidden="true"/>}<small>{g.description}</small></button>)}</div>}
    {(!issue.goals.length||goal)&&<>
     <label htmlFor={id+'-detail'}>{goal?.needsDetail||!issue.goals.length?(issue.detailLabel??'补充一点具体内容'):'还有想补充的吗？（可选）'}</label>
     <Textarea id={id+'-detail'} disabled={blocked} value={detail} maxLength={1200} onChange={e=>setDetail(e.target.value)} placeholder={goal?.needsDetail?(issue.id==='meaning'?'例如：图里写“自动完成”，实际还需要我手动确认。':'例如：我想放大中间“生成方案”的那部分。'):issue.id==='other'?'例如：第二张画面太挤，我只想让人看到最终结果。':'可以说是哪张图、哪一段，或想保留什么。'}/>
     {goal&&<div className="creative-feedback-summary" role="status"><strong>这次准备怎么改</strong><p>{goal.description}</p><small>其余没有提到的内容尽量保留。</small></div>}
     {error&&<p role="alert">{error}</p>}
     <Button disabled={blocked||!ready} onClick={()=>void submit()}>{busy?'正在提交修改意见…':'先看修改方案'}</Button>
     <p className="creative-feedback-hint">先准备方案，确认后再制作。当前成品会保留，准备方案可能消耗模型额度。</p>
    </>}
   </>}
  </>}
 </section>;
}
