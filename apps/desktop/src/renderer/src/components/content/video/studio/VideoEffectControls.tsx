import { useState } from 'react';
import { VIDEO_EFFECT_ASPECTS, type Asset, type VideoEffectAspect, type VideoEffectSelection } from '@gravity/core';
import type { GuidedVideoJudgment, GuidedVideoReview, GuidedVideoPlan } from '../../../../../../main/media/video/guidedVideo';
import { Button } from '@/components/ui/button';
import GuidedVideoPlayer from '../guided/GuidedVideoPlayer';
export const effectLabels:Record<VideoEffectAspect,string>={look:'画面的光线、颜色和构图',camera:'镜头怎样靠近、远离或转动',action:'人物或物体怎样动、动得多快'};
export function ReferenceMoment({taskId,reference,disabled,onPick}:{taskId:string;reference:Asset;disabled:boolean;onPick:(range:{start:number;end:number})=>void}) {
 const [position,setPosition]=useState({time:0,duration:0});
 const duration=position.duration, start=Math.max(0,Math.min(Math.floor(position.time*100)/100,duration-2)),end=Math.min(duration,start+6);
 return <section><h3>具体是哪一段，让你想做出同样的感觉？</h3><p>播放或拖到喜欢的片段开头，再点下面的按钮。我们先研究这一小段，不用你填写时间码。</p><GuidedVideoPlayer taskId={taskId} assetId={reference.id} filePath={reference.filePath!} label="选择参考片段" onPosition={(time,duration)=>setPosition({time,duration})}/><Button disabled={disabled||!Number.isFinite(duration)||duration<2} onClick={()=>onPick({start,end})}>就从这里开始看 {duration>=2?`${start.toFixed(2)}–${end.toFixed(2)} 秒`:''}</Button>{duration>0&&duration<2&&<p>这条视频不足2秒，请换一个参考。</p>}</section>;
}
export function EffectFocus({onPick,disabled}:{onPick:(focus:VideoEffectSelection['focus'])=>void;disabled:boolean}) {
 return <section><h3>这一段，你最希望哪里接近？</h3><p>先选最在意的一件事。其余部分也会一起核对。</p><div className="guided-video-actions">{VIDEO_EFFECT_ASPECTS.map(k=><Button key={k} disabled={disabled} onClick={()=>onPick(k)}>{effectLabels[k]}</Button>)}</div><p>当前先还原无声画面；配乐、对白、口型和逐帧复刻不在这一步的保证范围。</p></section>;
}
export function EffectJudgment({plan,judgments,review,disabled,onJudge,onReview,onFeedback}:{plan:GuidedVideoPlan;judgments:GuidedVideoJudgment[];review?:GuidedVideoReview;disabled:boolean;onJudge:(aspect:VideoEffectAspect,verdict:GuidedVideoJudgment['verdict'])=>Promise<boolean>;onReview:()=>Promise<void>;onFeedback:(text:string)=>void}) {
 const [index,setIndex]=useState(()=>{const pending=VIDEO_EFFECT_ASPECTS.findIndex(k=>judgments.find(j=>j.aspect===k)?.verdict!=='close');return pending<0?2:pending;}),aspect=VIDEO_EFFECT_ASPECTS[index],current=judgments.find(j=>j.aspect===aspect),observation=review?.items.find(i=>i.aspect===aspect);
 if(!plan.outline.match)return <p>这份旧方案还没有效果验收目标，请重新选择参考片段。</p>;
 return <section className="guided-effect-judgment"><h4>第 {index+1} / 3 项：{effectLabels[aspect]}</h4><p>我们说好的效果：{plan.outline.match[aspect]}</p><p>{current?current.verdict==='close'?'你已认可这一项':current.verdict==='different'?'这一项还需要调整':'这一项还没看准':'这一项还没有验收'}</p><div className="guided-video-actions"><Button disabled={disabled} onClick={()=>void onJudge(aspect,'close').then(saved=>{if(saved)setIndex(Math.min(2,index+1));})}>接近这个效果</Button><Button variant="outline" disabled={disabled} onClick={()=>void onJudge(aspect,'different').then(saved=>{if(saved)onFeedback(`${effectLabels[aspect]}还不够接近，保留其他已确认设定。`);})}>这里还不够像</Button><Button variant="ghost" disabled={disabled} onClick={()=>void onJudge(aspect,'uncertain')}>我还看不准</Button></div><p>看过后直接选择你的判断；不确定就选“我还看不准”。</p>
 <div className="guided-video-actions">{VIDEO_EFFECT_ASPECTS.map((k,i)=>{
   const verdict=judgments.find(j=>j.aspect===k)?.verdict;
   const status=verdict?({close:'已认可',different:'需修改',uncertain:'待看准'})[verdict]:'待判断';
   return <Button key={k} variant={index===i?'outline':'ghost'} aria-pressed={index===i} disabled={disabled} onClick={()=>setIndex(i)}>{({look:'画面',camera:'镜头',action:'动作'})[k]} · {status}</Button>;
 })}</div>
 <Button variant="outline" disabled={disabled} onClick={()=>void onReview()}>帮我对照画面找差异</Button><p>会调用图片理解服务。只能辅助检查可见变化，连续运镜和声音仍需要你判断，不会自动重生成。</p>
 {observation&&<div role="status"><p>辅助观察 · {observation.verdict==='close'?'采样画面较接近':observation.verdict==='different'?'发现可见差异':'仍需人工判断'}</p><p>{observation.evidence}</p>{observation.suggestion&&<Button variant="outline" disabled={disabled} onClick={()=>onFeedback(observation.suggestion)}>用这个差异调整方案</Button>}</div>}</section>;
}
