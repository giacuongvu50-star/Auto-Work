import { useEffect, useRef, useState } from 'react';
import type { Asset, CreativePlan, CreativeKind, CreativeMotion } from '@gravity/core';
import { creativeMotionAt, creativeMotionGeometry, creativeVideoLayout } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { fileUrl } from '@/lib/fileUrl';
import './creative-plan-editor.css';

type Step = 'shot' | 'change' | 'motion' | 'focus' | 'text' | 'timing';
const motions: { value: CreativeMotion; title: string; detail: string }[] = [
 { value: 'auto', title: '帮我安排', detail: '长截图缓慢展开，普通图片保持完整。' },
 { value: 'still', title: '保持静止', detail: '给观众时间读清文字和细节。' },
 { value: 'pan', title: '慢慢往下看', detail: '从选定位置往下看一小段，不快速扫过整张长图。' },
 { value: 'zoom', title: '轻轻拉近', detail: '轻微靠近完整画面，不裁掉边缘。' },
];
export default function CreativePlanEditor({plan,kind,materials=[],disabled,onSave}:{plan:CreativePlan;kind:CreativeKind;materials?:Asset[];disabled:boolean;onSave:(plan:CreativePlan)=>Promise<void>}){
 const [next,setNext]=useState(plan),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [step,setStep]=useState<Step>('shot'),[index,setIndex]=useState(0),[field,setField]=useState<'heading'|'caption'|'narration'>('heading'),[saving,setSaving]=useState(false);
 const title=useRef<HTMLHeadingElement>(null),savingLock=useRef(false);
 const shot=next.shots[index],material=materials.find(a=>a.id===shot?.assetId),blocked=disabled||saving;
 useEffect(()=>{if(step!=='shot')title.current?.focus();},[step,index]);
 function patch(value:Partial<CreativePlan['shots'][number]>){setNext(p=>({...p,shots:p.shots.map((s,i)=>i===index?{...s,...value}:s)}));setError('');setNotice('');}
 async function save(){if(blocked||savingLock.current)return;savingLock.current=true;setSaving(true);setError('');try{await onSave(next);setNotice('局部修改已保存为新版本，可以按新方案制作。');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{savingLock.current=false;setSaving(false);}}
 if(!shot)return null;
 const label=field==='heading'?'画面标题':field==='caption'?'画面说明':'配音文字';
 return <details className="creative-plan-editor"><summary>只调整某个画面，保留其他内容</summary>
  <p>先选一个想改的画面，我们一次调整一件事。保存为新版本，旧作品仍保留。</p>
  <fieldset disabled={blocked}>
   {step==='shot'?<><h4>你想先调整哪个画面？</h4><div className="creative-edit-choices">{next.shots.map((s,i)=><Button key={i} variant="outline" onClick={()=>{setIndex(i);setStep('change');setNotice('');}}>画面 {i+1} · {s.heading}</Button>)}</div></>:<>
    <Button variant="ghost" onClick={()=>{setStep(step==='change'?'shot':'change');setError('');}}>返回{step==='change'?'选择画面':'修改方向'}</Button>
    <h4 ref={title} tabIndex={-1}>画面 {index+1} · {shot.heading}</h4>
    <div className="creative-edit-layout">
     <div className="creative-edit-question">
      {step==='change'&&<><p>这个画面，你想改变什么？</p><div className="creative-edit-choices">
       {kind==='video'&&material?.type!=='video'&&<Button variant="outline" onClick={()=>setStep('motion')}>画面怎么展示</Button>}
       <Button variant="outline" onClick={()=>setStep('text')}>改一句文字</Button>
       {kind==='video'&&<Button variant="outline" onClick={()=>setStep('timing')}>看得太快或太慢</Button>}
      </div>{kind==='video'&&material?.type==='video'&&<p>这段保留原视频的运动，可以调整文字和停留时间。</p>}</>}
      {step==='motion'&&<><p>你希望观众怎么观看这张图？</p><div className="creative-edit-choices">{motions.map(m=><button type="button" key={m.value} aria-pressed={(shot.motion??'auto')===m.value} onClick={()=>patch({motion:m.value})}><strong>{m.title}</strong><span>{m.detail}</span></button>)}</div><Button variant="outline" onClick={()=>setStep('focus')}>接着选从哪里看</Button></>}
      {step==='focus'&&<><p>如果是长截图，先让观众看哪里？</p><div className="creative-edit-choices">{([{value:'full',title:'按整张图安排'},{value:'top',title:'先看上面的内容'},{value:'middle',title:'先看中间的重点'}] as const).map(o=><Button key={o.value} variant="outline" aria-pressed={(shot.framing??'full')===o.value} onClick={()=>patch({framing:o.value})}>{o.title}</Button>)}</div><p>完整静止会展示整张图；慢慢往下看会放大局部；轻轻拉近始终保留完整画面。可以播放右侧预览再决定。</p></>}
      {step==='text'&&<><label>想改哪一句？<select value={field} onChange={e=>setField(e.target.value as typeof field)}><option value="heading">画面标题</option><option value="caption">画面说明</option>{kind==='video'&&<option value="narration">配音文字</option>}</select></label><label>{label}<Textarea value={shot[field]} maxLength={field==='heading'?24:field==='caption'?52:80} onChange={e=>patch({[field]:e.target.value})}/></label></>}
      {step==='timing'&&<><p>这个画面停留多久，比较看得清？</p><label>画面停留秒数<input type="number" min={2} max={10} step={1} value={shot.durationSec} onChange={e=>patch({durationSec:Number(e.target.value)})}/></label><p>可选 2 至 10 秒；配音较长时，成片会延长到说完为止。</p></>}
     </div>
     {kind==='video'&&material?.type==='image'&&material.filePath&&<CreativeShotPreview key={material.filePath} plan={next} index={index} src={fileUrl(material.filePath)} disabled={blocked}/>}
    </div>
   </>}
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   <div className="creative-edit-save"><Button disabled={blocked||JSON.stringify(next)===JSON.stringify(plan)} onClick={()=>void save()}>{saving?'正在保存…':'保存局部修改'}</Button><small>只保存方案，不会自动制作或调用配音。</small></div>
  </fieldset>
 </details>;
}

function CreativeShotPreview({plan,index,src,disabled}:{plan:CreativePlan;index:number;src:string;disabled:boolean}){
 const [size,setSize]=useState<{width:number;height:number}>(),[failed,setFailed]=useState(false),[playing,setPlaying]=useState(false),[progress,setProgress]=useState(0),[reduced,setReduced]=useState(false);
 const shot=plan.shots[index],layout=creativeVideoLayout(plan.aspect);
 useEffect(()=>{const query=window.matchMedia('(prefers-reduced-motion: reduce)');const change=()=>setReduced(query.matches);change();query.addEventListener('change',change);return()=>query.removeEventListener('change',change);},[]);
 useEffect(()=>{setPlaying(false);setProgress(0);},[index,shot.motion,shot.framing,shot.durationSec,disabled]);
 useEffect(()=>{
  if(!playing||disabled||reduced)return;
  let frame=0,start:number|undefined;const tick=(now:number)=>{start??=now;const p=Math.min(1,(now-start)/(Math.max(2,Math.min(10,shot.durationSec||5))*1000));setProgress(p);if(p<1)frame=requestAnimationFrame(tick);else setPlaying(false);};frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[playing,disabled,reduced,shot.durationSec]);
 const geometry=size?creativeMotionGeometry({...size,viewportWidth:layout.media.width,viewportHeight:layout.media.height,motion:shot.motion,framing:shot.framing}):undefined;
 const state=geometry?creativeMotionAt(geometry,reduced?0:progress):undefined;
 return <figure className="creative-motion-preview"><strong>{shot.heading}</strong>
  <div className="creative-motion-viewport" style={{aspectRatio:`${layout.media.width}/${layout.media.height}`}}>
   {failed?<p role="status">这张素材暂时无法预览，请检查素材文件。</p>:<img src={src} alt="当前镜头取景预览" onLoad={e=>{const {naturalWidth:width,naturalHeight:height}=e.currentTarget;if(width&&height)setSize({width,height});}} onError={()=>setFailed(true)} style={geometry&&state?{width:`${geometry.width/layout.media.width*100}%`,height:`${geometry.height/layout.media.height*100}%`,left:`${geometry.x/layout.media.width*100}%`,transform:`translateY(${state.y/geometry.height*100}%) scale(${state.scale})`}:undefined}/>}
  </div><figcaption>{shot.caption}</figcaption>
  <Button variant="outline" disabled={disabled||failed||!geometry||reduced} onClick={()=>{if(playing)setPlaying(false);else{setProgress(0);setPlaying(true);}}}>{playing?'暂停预览':'播放取景预览'}</Button>
  <small>{reduced?'已按系统设置减少动态效果，成片仍使用你选择的展示方式。':'预览图片取景与运动，不播放配音；成片会加上标题入场。'}</small>
 </figure>;
}
