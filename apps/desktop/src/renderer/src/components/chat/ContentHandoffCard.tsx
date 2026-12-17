import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ArrowRight, FileText } from 'lucide-react';
import { CHANNEL_LABELS, parseContentHandoff } from '@gravity/core';
import './content-handoff.css';

type Destination={taskId:string;variantId:string;profileId:string};
export const ContentHandoffNavigation=createContext<((result:Destination)=>void)|null>(null);
export const ContentHandoffStrategyNavigation=createContext<((profileId:string)=>void)|null>(null);
export default function ContentHandoffCard({result,profileId,sessionId,busy,onSend}:{result:string;profileId:string|null;sessionId:string|null;busy:boolean;onSend:(text:string)=>void}){
 const navigate=useContext(ContentHandoffNavigation),openStrategy=useContext(ContentHandoffStrategyNavigation);
 const [needsStrategy,setNeedsStrategy]=useState<false|'strategy-missing'|'strategy-confirmation'>(false);
 const [saving,setSaving]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[editing,setEditing]=useState(false),[instruction,setInstruction]=useState('');
 const current=useRef({profileId,sessionId}),mounted=useRef(true),lock=useRef(false);
 current.current={profileId,sessionId};
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const handoff=parseContentHandoff(result);
 let ref:{messageId?:string;sessionId?:string}={};try{ref=JSON.parse(result);}catch{}
 if(!handoff||typeof ref.messageId!=='string'||typeof ref.sessionId!=='string')return <p role="status">这张行动卡无法读取，请重新整理作品。</p>;
 const draft=handoff.draft;
 const available=handoff.profileId===profileId&&ref.sessionId===sessionId;
 async function accept(){
  if(lock.current||!available||busy||!navigate)return;
  if(!window.dispatchEvent(new Event('gravity:before-content-handoff',{cancelable:true}))){setError('当前文案正在编辑，请先保存或取消编辑，再带入作品。');return;}
  lock.current=true;setSaving(true);setError('');setNeedsStrategy(false);
  const origin={profileId,sessionId};
  try{
   const destination=await window.gravity.chat.acceptContentHandoff(ref.sessionId!,ref.messageId!);
   if(!mounted.current||origin.profileId!==current.current.profileId||origin.sessionId!==current.current.sessionId)return;
   if(destination.profileId!==origin.profileId)throw new Error('工作空间已切换，请重新打开行动卡');
   if('blocked' in destination){setNeedsStrategy(destination.blocked);return;}
   setSaved(true);
   if(!window.dispatchEvent(new Event('gravity:before-content-handoff',{cancelable:true})))throw new Error('新方案已保存；请先保存或取消当前编辑，再点继续编辑。');
   try{for(const [key,value] of [[`task-variant:${destination.taskId}`,destination.variantId],[`task-stage:${destination.taskId}`,'copy']]){
    const name='gravity:workshop:'+key;localStorage.setItem(name,value);window.dispatchEvent(new CustomEvent('gravity:workshop-memory-changed',{detail:name}));
   }}catch{}
   setSaved(true);navigate(destination);
  }catch(e){if(mounted.current&&origin.profileId===current.current.profileId&&origin.sessionId===current.current.sessionId){const message=e instanceof Error?e.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,''):'暂时无法带入，请重试';if(message.includes('确认推广方向')||message.includes('确认策略'))setNeedsStrategy('strategy-confirmation');else setError(message);}}
  finally{lock.current=false;if(mounted.current)setSaving(false);}
 }
 return <section className="chat-content-handoff" aria-label="作品行动卡">
  <header><FileText size={18} aria-hidden="true"/><strong>{saved?'作品已带入编辑器':'作品草稿已整理'}</strong></header>
  <p className="chat-content-handoff-meta">{CHANNEL_LABELS[draft.channel]} · {draft.date} · {draft.mediaKind==='video'?'视频':'图文'}</p>
  <h3>{draft.title}</h3>
  <details><summary>核对正文与素材构思</summary><p className="chat-content-handoff-body">{draft.body}</p>
   {!!draft.hashtags.length&&<p>{draft.hashtags.join(' · ')}</p>}
   {draft.coverIdea&&<p>封面构思：{draft.coverIdea}</p>}
   {!!draft.mediaPlan.length&&<ol>{draft.mediaPlan.map((idea,i)=><li key={i}>{idea}</li>)}</ol>}
  </details>
  <p className="chat-content-handoff-hint">确认后保存为独立方案，再进入文案核对。图片、视频和发布由你继续操作。</p>
  {!available&&<p role="status">请在原工作空间和对话中继续这张行动卡。</p>}
  {needsStrategy&&available&&<div className="chat-content-handoff-prerequisite" role="status">
   <strong>{needsStrategy==='strategy-missing'?'先生成推广方向，再确认带入':'还差一步：确认推广方向'}</strong>
   <p>{needsStrategy==='strategy-missing'?'当前档案还没有推广方向。这篇草稿和素材构思已保留，可以先在当前对话中生成方向，确认后继续带入。':'这篇草稿和素材构思已保留。先核对并确认推广方向，再回到这张行动卡继续带入。'}</p>
   {needsStrategy==='strategy-missing'?<button type="button" disabled={busy||saving} onClick={()=>onSend(`请根据当前档案生成推广策略或定位方案。请先补齐所需诊断；如需选择赛道，请让我选择。请保留「${draft.title}」这张作品行动卡及原正文。策略生成后交给我核对确认，发布留待后续操作。`)}>在对话中生成推广方向<ArrowRight size={16} aria-hidden="true"/></button>:openStrategy&&<button type="button" disabled={busy||saving} onClick={()=>{if(!window.dispatchEvent(new Event('gravity:before-content-handoff',{cancelable:true}))){setError('请先保存或取消当前文案编辑，再查看推广方向。');return;}openStrategy(profileId!);}}>确认推广方向<ArrowRight size={16} aria-hidden="true"/></button>}
  </div>}
  {error&&<p role="alert">{error}</p>}
  <div className="chat-content-handoff-actions">
   <button type="button" disabled={!available||busy||saving||!navigate} onClick={()=>void accept()}>{saving?'正在保存…':saved?'继续编辑这篇作品':needsStrategy==='strategy-missing'?'检查进度并继续':needsStrategy?'已确认，继续带入':'带入编辑器并继续'}<ArrowRight size={16} aria-hidden="true"/></button>
   <button type="button" disabled={!available||busy||saving} onClick={()=>setEditing(value=>!value)}>先调整内容</button>
  </div>
  {editing&&<form onSubmit={event=>{event.preventDefault();if(!instruction.trim()||busy||saving||!available)return;onSend(`请根据以下修改重新整理《${draft.title}》的作品行动卡，保留其他已确认内容：${instruction.trim()}`);setEditing(false);setInstruction('');}}>
   <label>想调整什么？<textarea value={instruction} onChange={event=>setInstruction(event.target.value)} maxLength={2000} placeholder="例如：标题更直接，正文缩短到 300 字"/></label>
   <button disabled={!instruction.trim()||busy||saving||!available} type="submit">提交修改</button>
  </form>}
 </section>;
}
