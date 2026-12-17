import { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/fileUrl';
import { referenceError } from '@/lib/referenceError';
/** One clock, explicit audio source. Both previews are real transcodes of saved assets. */
export default function ReplicaCompare({taskId,referenceId,outputId,start,end,onViewed}:{taskId:string;referenceId:string;outputId?:string;start:number;end:number;onViewed?:()=>void}) {
  const original=useRef<HTMLVideoElement>(null),result=useRef<HTMLVideoElement>(null);
  const [paths,setPaths]=useState<string[]>([]),[error,setError]=useState(''),[playing,setPlaying]=useState(false),[time,setTime]=useState(0),[audio,setAudio]=useState<'source'|'result'>('result');
  const [previewVersion,setPreviewVersion]=useState(0);
  const duration=end-start;
  const watched=useRef(0),last=useRef(0);
  useEffect(()=>{let alive=true;setPaths([]);setError('');setPlaying(false);setTime(0);watched.current=0;last.current=0;
    Promise.all([referenceId,...(outputId?[outputId]:[])].map(id=>window.gravity.replica.preview(taskId,id))).then(p=>{if(alive)setPaths(p);}).catch(e=>{if(alive)setError(referenceError(e));});
    return()=>{alive=false;original.current?.pause();result.current?.pause();};
  },[taskId,referenceId,outputId,start,end,previewVersion]);
  function seek(t:number){const next=Math.max(0,Math.min(duration,t));if(original.current)original.current.currentTime=start+next;if(result.current)result.current.currentTime=next;setTime(next);last.current=next;}
  function pause(){original.current?.pause();result.current?.pause();setPlaying(false);}
  async function play(){if(!original.current)return;setError('');if(time>=duration-.05)seek(0);try{await Promise.all([original.current.play(),...(result.current?[result.current.play()]:[])]);setPlaying(true);}catch{pause();setError('视频未能播放，请重新载入预览后重试');}}
  function tick(){const a=original.current,b=result.current;if(!a)return;const t=Math.max(0,a.currentTime-start),delta=t-last.current;if(!a.paused&&delta>0&&delta<1&&(!b||b.readyState>=2))watched.current+=delta;last.current=t;setTime(Math.min(duration,t));if(b&&Math.abs(b.currentTime-t)>.12)b.currentTime=t;if(t>=duration-.05){pause();if(watched.current>=duration*.85)onViewed?.();}}
  return <section className="replica-compare" aria-label="参考与成果同步对照">
    <div className="replica-players"><figure><figcaption>原片 · {start.toFixed(2)}–{end.toFixed(2)} 秒</figcaption><video ref={original} src={paths[0]?fileUrl(paths[0]):undefined} muted={outputId?audio!=='source':false} preload="metadata" playsInline onLoadedMetadata={()=>seek(0)} onTimeUpdate={tick} onEnded={()=>{pause();if(watched.current>=duration*.85)onViewed?.();}} onError={()=>setError('原片预览无法播放，请重新载入制作单')} aria-label="原片镜头"/></figure>
    {outputId&&<figure><figcaption>我的镜头 · {duration.toFixed(2)} 秒</figcaption><video ref={result} src={paths[1]?fileUrl(paths[1]):undefined} muted={audio!=='result'} preload="metadata" playsInline onError={()=>{pause();setError('成果预览无法播放，请重新载入制作单');}} aria-label="我的镜头"/></figure>}</div>
    {!paths.length&&<p role="status">正在准备可播放的预览…</p>}
    <div className="replica-actions"><Button variant="outline" disabled={!paths.length||!!error} onClick={()=>playing?pause():void play()}>{playing?<Pause size={17}/>:<Play size={17}/>} {playing?'暂停':'同步播放'}</Button><Button variant="ghost" disabled={!paths.length} onClick={()=>{pause();seek(0);}}><RotateCcw size={17}/>从头对照</Button>{outputId&&<label className="replica-audio"><Volume2 size={17}/>听<select aria-label="对照声音来源" value={audio} onChange={e=>setAudio(e.target.value as typeof audio)}><option value="result">我的镜头</option><option value="source">原片</option></select></label>}<span>{time.toFixed(1)} / {duration.toFixed(1)} 秒</span></div>
    <input type="range" min={0} max={duration} step={.05} value={time} aria-label="同步对照进度" disabled={!paths.length} onChange={e=>{pause();seek(Number(e.target.value));}}/>
    {error&&<div><p role="alert">{error}</p><Button variant="outline" onClick={()=>{pause();setPreviewVersion(v=>v+1);}}>重新载入预览</Button></div>}
  </section>;
}
