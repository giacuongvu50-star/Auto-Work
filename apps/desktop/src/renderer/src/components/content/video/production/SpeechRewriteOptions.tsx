import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
const directions=[['spoken','更口语'],['concise','更简短'],['warmer','更亲切'],['faithful','贴近原意']] as const;
export default function SpeechRewriteOptions({taskId,preparationId,shot,kind,speaker,listener,text,disabled,onApply}:{taskId:string;preparationId:string;shot:number;kind:'dialogue'|'voiceover';speaker:string;listener?:string;text:string;disabled:boolean;onApply:(text:string)=>void}){
 const [suggestion,setSuggestion]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const generation=useRef(0);
 useEffect(()=>{generation.current++;setSuggestion('');setError('');setBusy('');return()=>{generation.current++;};},[text,speaker,listener,kind,preparationId,shot]);
 async function rewrite(direction:typeof directions[number][0],label:string){
  const request=++generation.current;setBusy(label);setError('');setSuggestion('');
  try{const value=await window.gravity.productionVideo.rewriteSpeech(taskId,{preparationId,shot,kind,speaker,...(listener?{listener}:{}),text,direction});if(request===generation.current)setSuggestion(value);}
  catch{if(request===generation.current)setError('暂时未能改写，原文已保留。可以重试或直接编辑。');}
  finally{if(request===generation.current)setBusy('');}
 }
 return <div className="speech-rewrite-options">
  <p>想往哪个方向改？</p>
  <div className="speech-rewrite-buttons">{directions.map(([id,label])=><Button key={id} variant="outline" disabled={disabled||!!busy||!text.trim()||!speaker.trim()} onClick={()=>void rewrite(id,label)}>{label}</Button>)}</div>
  {busy&&<p role="status">正在生成“{busy}”版本…</p>}
  {error&&<p role="alert">{error}</p>}
  {suggestion&&<div className="speech-rewrite-preview"><p><strong>建议版本</strong></p><p>{suggestion}</p><Button disabled={disabled} onClick={()=>{onApply(suggestion);setSuggestion('');}}>采用这版</Button><Button variant="ghost" disabled={disabled} onClick={()=>setSuggestion('')}>保留原文</Button></div>}
 </div>;
}
