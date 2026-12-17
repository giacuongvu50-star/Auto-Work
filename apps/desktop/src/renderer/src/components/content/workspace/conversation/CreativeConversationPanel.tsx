import { useEffect, useRef, useState } from 'react';
import type { CreativeConversation, CreativeKind } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import './creative-conversation.css';

export default function CreativeConversationPanel({taskId,kind,disabled,onConfirmed,continueOnChoice=false}:{taskId:string;kind:CreativeKind;disabled:boolean;onConfirmed:()=>Promise<void>;continueOnChoice?:boolean}) {
 const [conversation,setConversation]=useState<CreativeConversation>(),[input,setInput]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const epoch=useRef(0),lock=useRef(false),retry=useRef<{text:string;id:string}|undefined>(undefined),composer=useRef<HTMLTextAreaElement>(null);
 async function load(ticket=epoch.current){try{const next=await window.gravity.creative.conversation(taskId,kind);if(ticket===epoch.current){setConversation(next);setError('');}}catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:String(e));}}
 useEffect(()=>{const ticket=++epoch.current;void load(ticket);return()=>{epoch.current++;};},[taskId,kind]);
 async function send(text=input,adopt=false){
  if(lock.current||disabled||!text.trim()||!conversation)return;
  const message=(text!==input&&input.trim()?input.trim()+"\n"+text:text).trim(),ticket=epoch.current;
  if(retry.current?.text!==message)retry.current={text:message,id:crypto.randomUUID()};
  lock.current=true;setBusy(true);setError('');setInput(message);
  try{const next=await window.gravity.creative.conversationTurn(taskId,kind,conversation.id,retry.current.id,message);if(ticket===epoch.current){setConversation(next);setInput('');retry.current=undefined;
   if(adopt&&next.reply?.proposal){const saved=await window.gravity.creative.confirmConversation(taskId,kind,next.id);if(ticket===epoch.current){setConversation(saved);await onConfirmed();}}
   else composer.current?.focus();}}
  catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:String(e));}
  finally{lock.current=false;if(ticket===epoch.current)setBusy(false);}
 }
 async function confirm(){
  if(lock.current||disabled||!conversation)return;
  const ticket=epoch.current;lock.current=true;setBusy(true);setError('');
  try{const next=await window.gravity.creative.confirmConversation(taskId,kind,conversation.id);if(ticket===epoch.current){setConversation(next);await onConfirmed();}}
  catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:String(e));}
  finally{lock.current=false;if(ticket===epoch.current)setBusy(false);}
 }
 const reply=conversation?.reply;
 return <section className="creative-conversation" aria-label="聊聊创作想法">
  <h3>确定这次的制作样式</h3>
  <p>沿用任务里已确认的信息，只补充影响画面的关键偏好；其余细节可以在方案里调整。</p>
  {!conversation&&!error&&<p role="status">正在找回这次的对话…</p>}
  {conversation&&<>
   {conversation.messages.length>2&&<details className="creative-conversation-history"><summary>回看之前的对话</summary>{conversation.messages.slice(0,-1).map((m,i)=><div className={`creative-message creative-message-${m.role}`} key={i}><strong>{m.role==='user'?'你':'创作搭档'}</strong><p>{m.text}</p>{m.reply?.ideas.map((idea,j)=><p key={j}>{idea.title}：{idea.opening} · {idea.visual}</p>)}{m.reply?.question&&<p>{m.reply.question}</p>}</div>)}</details>}
   {conversation.messages.length>1&&<div className="creative-message creative-message-user"><strong>你刚才说</strong><p>{conversation.messages.at(-2)?.text}</p></div>}
   <div className="creative-message creative-message-assistant"><p>{conversation.messages.at(-1)?.text}</p>
    {!!reply?.ideas.length&&<div className="creative-idea-list" aria-label="可以比较的画面构想"><p>{continueOnChoice?'选择后直接继续，后面仍可修改。':'先用文字想象一下画面'}</p>{reply.ideas.map((idea,i)=><article key={i}><h4>{idea.title}</h4><p><strong>开头这样说：</strong>{idea.opening}</p><p><strong>画面里看到：</strong>{idea.visual}</p><p><strong>给人的感觉：</strong>{idea.feeling}</p><Button variant="outline" disabled={busy||disabled} onClick={()=>void send(`我更喜欢「${idea.title}」这个方向，尤其是：${idea.opening}。${idea.visual}`,continueOnChoice)}>{continueOnChoice?'选这个，继续':'更接近这个感觉'}</Button></article>)}</div>}
    {reply?.question&&!reply.proposal&&<p className="creative-current-question">{reply.question}</p>}
   </div>
   {reply&&<aside className="creative-understanding"><h4>目前，我们想做的是</h4><p>{reply.understanding}</p>{!!reply.uncertain.length&&<><p>暂定安排与待补素材（不必逐项回答）：</p><ul>{reply.uncertain.map((s,i)=><li key={i}>{s}</li>)}</ul></>}{reply.proposal&&<><Button disabled={busy||disabled||!!input.trim()} onClick={()=>void confirm()}>{continueOnChoice?'采用这个方向，继续':'方向对了，接着看参考'}</Button><p>只确认方向，这一步还不会制作图片或视频。</p></>}</aside>}
   <form onSubmit={e=>{e.preventDefault();void send();}}>
    <label htmlFor={`creative-thought-${taskId}`}>你的想法</label>
    <Textarea ref={composer} id={`creative-thought-${taskId}`} value={input} onChange={e=>setInput(e.target.value)} disabled={busy||disabled} maxLength={2000} placeholder="随便说就好，也可以说哪里不喜欢……" rows={3}/>
    <div className="creative-reply-options">{(reply?.proposal?[]:reply?.suggestions.length?reply.suggestions:!reply?['按当前任务推荐样式','我还没想清楚，先给我几个具体例子']:[]).map(s=><Button key={s} type="button" variant="outline" disabled={busy||disabled} onClick={()=>void send(s)}>{s}</Button>)}</div>
    <Button type="submit" disabled={busy||disabled||!input.trim()}>{busy?'正在整理这次想法…':'发送想法'}</Button>
   </form>

  </>}
  {busy&&<p role="status">正在理解你的想法，请稍候。完成的对话会保存在这个任务里。</p>}
  {error&&<div role="alert"><p>{error}</p><Button variant="outline" disabled={busy||disabled} onClick={()=>void load()}>重新载入对话，保留输入</Button></div>}
 </section>;
}
