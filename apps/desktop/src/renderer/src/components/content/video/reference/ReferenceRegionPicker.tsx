import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {sameReferenceRegion,type ReferenceRegion} from '@gravity/core';
import {Button} from '@/components/ui/button';
import {fileUrl} from '@/lib/fileUrl';

const presets:{label:string;region?:ReferenceRegion}[]=[
  {label:'整个画面'}, {label:'上半部分',region:{x:0,y:0,width:1,height:.5}},
  {label:'下半部分',region:{x:0,y:.5,width:1,height:.5}},
  {label:'左半部分',region:{x:0,y:0,width:.5,height:1}},
  {label:'右半部分',region:{x:.5,y:0,width:.5,height:1}},
];
/** Overlay uses the decoded video's aspect ratio, never the surrounding letterbox. */
export function ReferenceRegionPicker({taskId,assetId,region,disabled,onChange,onPosition}:{taskId:string;assetId:string;region?:ReferenceRegion;disabled:boolean;onChange:(r?:ReferenceRegion)=>void;onPosition:(time:number,duration:number)=>void}) {
  const [src,setSrc]=useState(''),[error,setError]=useState(''),[drawing,setDrawing]=useState(false),[draft,setDraft]=useState<ReferenceRegion>(),[ratio,setRatio]=useState(16/9),[time,setTime]=useState(0),[duration,setDuration]=useState(0),[playing,setPlaying]=useState(false);
  const video=useRef<HTMLVideoElement>(null),origin=useRef<{x:number;y:number}|undefined>(undefined);
  useEffect(()=>{let live=true;setSrc('');setError('');setDrawing(false);setDraft(undefined);setTime(0);setDuration(0);setPlaying(false);
    window.gravity.guidedVideo.preview(taskId,assetId).then(path=>{if(live)setSrc(path);}).catch(()=>{if(live)setError('参考预览未能打开，请重新载入参考。');});return()=>{live=false;};},[taskId,assetId]);
  const selected=draft??region??{x:0,y:0,width:1,height:1};
  function point(e:PointerEvent<HTMLDivElement>){const rect=e.currentTarget.getBoundingClientRect();return {x:Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height))};}
  function rectangle(e:PointerEvent<HTMLDivElement>){const p=point(e),a=origin.current!;return {x:Math.min(a.x,p.x),y:Math.min(a.y,p.y),width:Math.abs(a.x-p.x),height:Math.abs(a.y-p.y)};}
  return <section className="reference-region-picker" aria-label="参考画面选区">
    <h4>只参考哪部分画面？</h4>
    <p>上下对比或画面有留白时，可只选你想借鉴的版本。</p>
    <div className="guided-video-actions">{presets.map(p=><Button key={p.label} variant="outline" disabled={disabled} aria-pressed={sameReferenceRegion(region,p.region)} onClick={()=>{setDraft(undefined);setDrawing(false);onChange(p.region);}}>{p.label}</Button>)}</div>
    {src?<>
      <div className="reference-region-canvas" style={{aspectRatio:ratio,maxWidth:Math.min(720,420*ratio)}}>
        <video ref={video} src={fileUrl(src)} playsInline preload="metadata" aria-label="原始参考画面" onLoadedMetadata={e=>{const v=e.currentTarget;setRatio(v.videoWidth/v.videoHeight);setDuration(v.duration);onPosition(v.currentTime,v.duration);}} onTimeUpdate={e=>{setTime(e.currentTarget.currentTime);onPosition(e.currentTarget.currentTime,e.currentTarget.duration);}} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onError={()=>setError('参考预览无法播放，请重新载入参考。')}/>
        <div className="reference-region-overlay" data-drawing={drawing&&!disabled} aria-hidden="true"
          onPointerDown={e=>{if(!drawing||disabled)return;video.current?.pause();origin.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);setDraft({...origin.current,width:0,height:0});}}
          onPointerMove={e=>{if(origin.current&&!disabled)setDraft(rectangle(e));}}
          onPointerUp={e=>{if(!origin.current)return;const r=rectangle(e);origin.current=undefined;setDraft(undefined);if(!disabled&&r.width>=.02&&r.height>=.02){onChange(r);setDrawing(false);}}}
          onPointerCancel={()=>{origin.current=undefined;setDraft(undefined);}}>
          <div className="reference-region-box" style={{left:`${selected.x*100}%`,top:`${selected.y*100}%`,width:`${selected.width*100}%`,height:`${selected.height*100}%`}}/>
        </div>
      </div>
      <div className="guided-video-actions"><Button variant="outline" disabled={disabled||!!error} onClick={()=>{if(!video.current)return;if(video.current.paused)void video.current.play().catch(()=>setError('预览未能播放'));else video.current.pause();}}>{playing?'暂停':'播放参考'}</Button><Button variant="outline" disabled={disabled||!!error} aria-pressed={drawing} onClick={()=>{video.current?.pause();setDrawing(!drawing);}}>{drawing?'取消框选':'自己框选画面'}</Button><span>{time.toFixed(1)} / {duration.toFixed(1)} 秒</span></div>
      <label>预览时间<input aria-label="预览时间" type="range" min={0} max={duration||1} step={.1} value={time} disabled={disabled||!duration} onChange={e=>{if(video.current)video.current.currentTime=Number(e.target.value);}}/></label>
      {drawing&&<p role="status">在画面上拖动框选；也可使用下方滑块微调。</p>}
      <details><summary>微调选区（支持键盘）</summary><div className="reference-region-sliders">{(['x','y','width','height'] as const).map((key,i)=><label key={key}>{['左右位置','上下位置','选区宽度','选区高度'][i]}<input type="range" min={(key==='width'||key==='height')?.02:0} max={key==='x'?1-selected.width:key==='y'?1-selected.height:key==='width'?1-selected.x:1-selected.y} step={.001} disabled={disabled} value={selected[key]} onChange={e=>onChange({...selected,[key]:Number(e.target.value)})}/></label>)}</div></details>
    </>:<p role="status">{error||'正在载入参考画面…'}</p>}
    {src&&error&&<p role="alert">{error}</p>}
    <p className="guided-video-note">选区用于参考分析、参考图和试片。声音仍保留原视频音轨；画面选区不会自动分离不同版本的声音。</p>
  </section>;
}
