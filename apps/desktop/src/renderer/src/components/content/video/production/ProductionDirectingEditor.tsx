import {useEffect,useRef,useState} from 'react';
import {emptyDirecting,parseProductionDirecting,shotDesign,directingFrameSignature,type DirectingRecord,type ProductionDirecting,type ProductionCharacter,type ProductionScript} from '@gravity/core';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {fileUrl} from '@/lib/fileUrl';
import {useWorkshopMemory} from '../../workspace/tasks/useWorkshopMemory';
type Images={id:string;title:string;filePath?:string}[];
export default function ProductionDirectingEditor({taskId,profileId,intent,mode,ratio,scriptType,script,disabled,onSaved,onDirty}:{taskId:string;profileId:string;intent:string;mode:'idea'|'reference';ratio:'9:16'|'16:9';scriptType?:'story'|'demo';script?:ProductionScript|null;disabled:boolean;onSaved:(plan:ProductionDirecting)=>void;onDirty:(dirty:boolean)=>void}){
 const [record,setRecord]=useState<DirectingRecord|null>(null),[plan,setPlan]=useState(emptyDirecting),[library,setLibrary]=useState<ProductionCharacter[]>([]),[images,setImages]=useState<Images>([]);
 const [reload,setReload]=useState(0);
 const [loaded,setLoaded]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const [draftText,saveDraft]=useWorkshopMemory('production-directing:'+profileId+':'+taskId);
 const mounted=useRef(true),working=useRef(false),callbacks=useRef({onSaved,onDirty});callbacks.current={onSaved,onDirty};
 const dirty=loaded&&JSON.stringify(plan)!==JSON.stringify(record?.plan??emptyDirecting());
 const blocked=disabled||!!busy||!loaded;
 useEffect(()=>{
  mounted.current=true;setError('');
  void window.gravity.productionStudio.state(taskId).then(s=>{if(!mounted.current)return;setRecord(s.record);setLibrary(s.characters);setImages(s.images);let value=s.record?.plan??emptyDirecting();
   try{const draft=JSON.parse(draftText);if(reload===0&&draft.base===(s.record?.revision??null)&&draft.plan&&Array.isArray(draft.plan.characters)&&Array.isArray(draft.plan.shots)&&Array.isArray(draft.plan.scenes))value=draft.plan;}catch{}
   setPlan(value);setLoaded(true);if(s.record)callbacks.current.onSaved(s.record.plan);
  }).catch(e=>{if(mounted.current)setError(e.message);});
  return()=>{mounted.current=false;};
 },[taskId,profileId,reload]);
 useEffect(()=>{callbacks.current.onDirty(dirty);if(loaded)saveDraft(JSON.stringify({base:record?.revision??null,plan}));},[dirty,plan,record?.revision,loaded,saveDraft]);
 async function run(label:string,fn:()=>Promise<void>){if(working.current)return;working.current=true;setBusy(label);setError('');try{await fn();}catch(e){if(mounted.current)setError((e as Error).message);}finally{working.current=false;if(mounted.current)setBusy('');}}
 function changed(next:ProductionDirecting){setPlan(next);}
 function adopt(next:DirectingRecord){if(!mounted.current)return;setRecord(next);setPlan(next.plan);callbacks.current.onSaved(next.plan);}
 function character(index:number,patch:Partial<ProductionCharacter>){changed({...plan,characters:plan.characters.map((c,i)=>i===index?{...c,...patch}:c)});}
 const field=(label:string,value:string,onChange:(text:string)=>void,max=1200)=><label className="production-directing-field"><span>{label}</span><Textarea aria-label={label} value={value} maxLength={max} disabled={blocked} onChange={e=>onChange(e.target.value)}/></label>;
 return <details className="production-directing-editor">
  <summary>人物、剧本与分镜预览{dirty?' · 有未保存修改':''}</summary>
  <p>先整理人物与故事，再核对每个镜头。保存只更新制作资料，重新整理分镜后才用于视频生成。</p>
  {!loaded&&!error&&<p role="status">正在读取人物与剧本…</p>}
  {loaded&&<>
   <label className="production-directing-field"><span>故事类型</span><select aria-label="故事类型" value={mode==='reference'?'reference':plan.mode} disabled={blocked||mode==='reference'} onChange={e=>changed({...plan,mode:e.target.value as ProductionDirecting['mode']})}><option value="original">原创虚构</option><option value="factual">真实经历或产品故事</option><option value="reference">参考复刻</option></select></label>
   {field('故事梗概',plan.synopsis,t=>changed({...plan,synopsis:t}),4000)}
   <div className="production-directing-actions"><Button variant="outline" disabled={blocked||!intent.trim()} onClick={()=>void run('正在整理剧本草稿',async()=>{const next=await window.gravity.productionStudio.draft(taskId,intent,{...plan,mode:mode==='reference'?'reference':plan.mode},scriptType);if(mounted.current)setPlan(next);})}>根据想法完善人物与剧本</Button></div>
   <h4>人物</h4>
   <p>参考图从当前工作空间的图片素材中选择。第一张人物参考用于关键帧和首镜，其余人物通过设定描述；不能保证生成身份完全一致。</p>
   <label className="production-directing-field"><span>从人物库复用</span><select aria-label="从人物库复用" value="" disabled={blocked||plan.characters.length>=6} onChange={e=>{const c=library.find(x=>x.id===e.target.value);if(c)changed({...plan,characters:[...plan.characters,{...c,id:crypto.randomUUID()}]});}}><option value="">选择已保存人物</option>{library.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
   {plan.characters.map((c,index)=><details key={c.id} className="production-directing-character"><summary>{c.name||'未命名人物'}</summary>
    {field('人物名称',c.name,t=>character(index,{name:t}),80)}
    <div className="production-directing-fields">{field('外观',c.appearance,t=>character(index,{appearance:t}))}{field('服装',c.wardrobe,t=>character(index,{wardrobe:t}))}{field('声音表达',c.voice,t=>character(index,{voice:t}))}{field('性格与人物关系',c.relationship,t=>character(index,{relationship:t}))}{field('必须保持',c.fixed,t=>character(index,{fixed:t}))}{field('允许变化',c.flexible,t=>character(index,{flexible:t}))}</div>
    <label className="production-directing-field"><span>人物参考图</span><select aria-label="人物参考图" value={c.referenceAssetId??''} disabled={blocked} onChange={e=>character(index,{referenceAssetId:e.target.value||undefined})}><option value="">无参考图，仅使用文字设定</option>{images.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
    {images.find(a=>a.id===c.referenceAssetId)?.filePath&&<img className="production-character-image" src={fileUrl(images.find(a=>a.id===c.referenceAssetId)!.filePath!)} alt={c.name+'的参考图'}/>}
    <div className="production-directing-actions"><Button variant="outline" disabled={blocked||!c.name.trim()} onClick={()=>void run('正在保存人物',async()=>{const saved=await window.gravity.productionStudio.character(taskId,c);if(mounted.current)setLibrary(old=>[...old,saved]);})}>另存到人物库</Button><Button variant="ghost" disabled={blocked} onClick={()=>changed({...plan,characters:plan.characters.filter((_,i)=>i!==index)})}>从本剧本移除人物</Button></div>
   </details>)}
   <Button variant="outline" disabled={blocked||plan.characters.length>=6} onClick={()=>changed({...plan,characters:[...plan.characters,{id:crypto.randomUUID(),name:'新人物',appearance:'',wardrobe:'',voice:'',relationship:'',fixed:'',flexible:''}]})}>添加人物</Button>
   <h4>场景与剧情</h4>
   {plan.scenes.map((s,index)=><details key={s.id}><summary>场景 {index+1} · {s.setting||'待填写'}</summary>{field('地点、时段与光线',s.setting,t=>changed({...plan,scenes:plan.scenes.map((x,i)=>i===index?{...x,setting:t}:x)}))}{field('关键道具与参考要求',s.props??'',t=>changed({...plan,scenes:plan.scenes.map((x,i)=>i===index?{...x,props:t}:x)}))}{field('场景行动',s.action,t=>changed({...plan,scenes:plan.scenes.map((x,i)=>i===index?{...x,action:t}:x)}))}{field('情绪推进',s.emotion,t=>changed({...plan,scenes:plan.scenes.map((x,i)=>i===index?{...x,emotion:t}:x)}),400)}<Button variant="ghost" disabled={blocked} onClick={()=>changed({...plan,scenes:plan.scenes.filter((_,i)=>i!==index),shots:plan.shots.map(shot=>shot.sceneId===s.id?{...shot,sceneId:undefined}:shot)})}>移除此场景</Button></details>)}
   <Button variant="outline" disabled={blocked||plan.scenes.length>=12} onClick={()=>changed({...plan,scenes:[...plan.scenes,{id:crypto.randomUUID(),setting:'',action:'',emotion:''}]})}>添加场景</Button>
   <h4>分镜编辑与关键帧</h4>
   <p>先整理分镜，再载入编辑。连续镜头的结束与下一镜开始须一致；台词仍在下方声音编辑区确认。</p>
   <div className="production-directing-actions"><Button variant="outline" disabled={blocked||!script} onClick={()=>changed({...plan,shots:script!.shots.map(shotDesign)})}>{plan.shots.length?'用当前方案替换编辑分镜':'载入当前分镜'}</Button>{!!plan.shots.length&&<Button variant="ghost" disabled={blocked} onClick={()=>changed({...plan,shots:[]})}>解除镜头锁定，按剧本重排</Button>}</div>
   <ol className="production-storyboard">{plan.shots.map((s,index)=>{const preview=record?.previews[s.id],image=images.find(a=>a.id===preview?.assetId),stale=preview&&preview.signature!==directingFrameSignature(plan,s,ratio);const update=(patch:Partial<typeof s>)=>changed({...plan,shots:plan.shots.map((x,i)=>i===index?{...x,...patch}:x)});return <li key={s.id}>
    <div className="production-storyboard-preview">{image?.filePath?<img src={fileUrl(image.filePath)} alt={'第'+(index+1)+'镜起始构图预览'}/>:<p>第 {index+1} 镜<br/>尚未生成构图预览</p>}</div>
    <div><strong>第 {index+1} 镜 · {s.start}–{s.end} 秒</strong><p>{s.purpose}</p><p>{s.action}</p>{stale&&<p role="status">人物、场景、镜头或画幅已修改，这张预览已过期。</p>}<p className="production-directing-note">关键帧是构图预览，不是生成结果或效果保证。</p>
    <Button variant="outline" disabled={blocked||dirty||!record} onClick={()=>void run('正在生成第'+(index+1)+'镜预览',async()=>{const next=await window.gravity.productionStudio.frame(taskId,record!.revision,s.id,ratio);adopt(next);const state=await window.gravity.productionStudio.state(taskId);if(mounted.current)setImages(state.images);})}>{image?'重新生成关键帧':'生成关键帧预览'}</Button>
    <details><summary>编辑此镜头</summary>{plan.scenes.length>0&&<label className="production-directing-field"><span>所属场景</span><select disabled={blocked} value={s.sceneId??''} onChange={e=>update({sceneId:e.target.value||undefined})}><option value="">使用本镜描述</option>{plan.scenes.map((scene,i)=><option key={scene.id} value={scene.id}>场景 {i+1} · {scene.setting}</option>)}</select></label>}{field('镜头目的',s.purpose,t=>update({purpose:t}),400)}{field('景别与构图',s.framing,t=>update({framing:t}),400)}{field('运镜',s.movement,t=>update({movement:t}),400)}{field('开始状态',s.initialState,t=>update({initialState:t}))}{field('可见动作',s.action,t=>update({action:t}))}{field('结束状态',s.endState,t=>update({endState:t}))}
     <label className="production-directing-field"><span>与前镜衔接</span><select aria-label="与前镜衔接" disabled={blocked} value={s.transition.kind} onChange={e=>update({transition:{...s.transition,kind:e.target.value as 'cut'|'continuous'}})}><option value="continuous">连续</option><option value="cut">切镜</option></select></label>
     {field('衔接说明',s.transition.explanation,t=>update({transition:{...s.transition,explanation:t}}),800)}
     {field('环境声',s.sound.ambience,t=>update({sound:{...s.sound,ambience:t}}),600)}{field('配乐',s.sound.music,t=>update({sound:{...s.sound,music:t}}),600)}
    </details></div>
   </li>;})}</ol>
   <div className="production-directing-actions"><Button disabled={blocked||!dirty} onClick={()=>void run('正在保存人物与剧本',async()=>adopt(await window.gravity.productionStudio.save(taskId,record?.revision??null,parseProductionDirecting({...plan,mode:mode==='reference'?'reference':plan.mode}))))}>保存人物、剧本与分镜</Button><Button variant="ghost" disabled={blocked||!dirty} onClick={()=>setPlan(record?.plan??emptyDirecting())}>撤销未保存修改</Button></div>
   {dirty&&<p role="status">修改已暂存本机。请先保存，再重新整理分镜；此时不会启动视频生成。</p>}
  </>}
  {error&&!busy&&<Button variant="outline" disabled={disabled} onClick={()=>setReload(n=>n+1)}>{loaded?'重新读取已保存资料（放弃未保存修改）':'重试读取'}</Button>}
  {busy&&<p role="status">{busy}…</p>}{error&&<p role="alert">{error}，原资料仍保留。</p>}
 </details>;
}
