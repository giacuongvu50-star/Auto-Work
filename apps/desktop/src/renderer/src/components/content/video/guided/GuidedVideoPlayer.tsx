import type {ReferenceRegion} from '@gravity/core';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/fileUrl';
import OpenInPlayer from '../../generation/OpenInPlayer';

/** Electron 不保证可解码平台 MP4，使用主进程缓存的 WebM 预览。 */
export default function GuidedVideoPlayer({taskId,assetId,filePath,label,onViewed,onPosition,range,region}:{taskId:string;assetId:string;filePath:string;label:string;onViewed?:()=>void;onPosition?:(time:number,duration:number)=>void;range?:{start:number;end:number};region?:ReferenceRegion}) {
  const [preview,setPreview]=useState(''),[error,setError]=useState('');
  const watched=useRef(0),last=useRef(0);
  useEffect(()=>{let live=true;setPreview('');setError('');watched.current=0;void window.gravity.guidedVideo.preview(taskId,assetId,region).then(path=>{if(live)setPreview(path);}).catch(e=>{if(live)setError(String(e.message??e));});return()=>{live=false;};},[taskId,assetId,region?.x,region?.y,region?.width,region?.height]);
  useEffect(()=>{watched.current=0;last.current=range?.start??0;},[range?.start,range?.end]);
  return <div>
    {preview&&!error?<video controls playsInline preload="metadata" src={fileUrl(preview)} aria-label={label}
      onLoadedMetadata={e=>{const v=e.currentTarget;v.currentTime=range?.start??0;last.current=v.currentTime;onPosition?.(v.currentTime,v.duration);}}
      onPlay={e=>{const v=e.currentTarget;if(range&&(v.currentTime<range.start||v.currentTime>=range.end-.05))v.currentTime=range.start;last.current=v.currentTime;}}
      onTimeUpdate={e=>{const v=e.currentTarget,delta=v.currentTime-last.current;last.current=v.currentTime;if(!v.paused&&delta>0&&delta<.8)watched.current+=delta;onPosition?.(v.currentTime,v.duration);const length=range?range.end-range.start:v.duration;if(Number.isFinite(length)&&watched.current>=length*.8)onViewed?.();if(range&&v.currentTime>=range.end){v.pause();}}}
      onError={()=>setError('内嵌预览无法播放，请用系统播放器查看。')}/>:<p role="status">{error||'正在准备可在这里播放的视频预览…'}</p>}
    {range&&<p>只对照 {range.start.toFixed(2)}–{range.end.toFixed(2)} 秒这一段；点击播放可重看。</p>}
    {error&&<><OpenInPlayer filePath={filePath} label={`用系统播放器看${label}`}/>{onViewed&&<Button variant="outline" onClick={onViewed}>我已在系统播放器看过</Button>}</>}
  </div>;
}
