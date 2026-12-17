import { playbackReference } from '@gravity/core';
import { referenceError } from '@/lib/referenceError';
import CreativeImageGallery,{creativeOutputFiles} from '../../images/CreativeImageGallery';
import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import { useEffect, useRef, useState } from 'react';
import type { Asset, CreativeKind, CreativePlan, PlanTask, CreativeSearchResult } from '@gravity/core';
import type { CreativeDraft, CreativeState } from '../../../../../../main/media/reference/referenceCreative';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import WorkshopTaskSelect from '../../workspace/tasks/WorkshopTaskSelect';
import OpenInPlayer from '../../generation/OpenInPlayer';
import { useWorkshopMemory } from '../../workspace/tasks/useWorkshopMemory';
import './reference-creative.css';

const empty: CreativeState = { references:[],materials:[],drafts:[],outputs:[],reviews:[] };
const checklist = {reference:'借鉴点与参考一致，未照搬参考内容',facts:'卖点有自有素材支撑，没有虚构结果',visual:'已预览，主体清楚，裁切与节奏合适',text:'文字可读，视频配音和字幕已核对'};
export default function ReferenceCreativePanel({kind,tasks,onGenerated,onOpenTask}:{kind:CreativeKind;tasks:PlanTask[];onGenerated?:()=>void;onOpenTask?:(id:string)=>void}) {
  const [picked,setPicked]=useWorkshopMemory('task:'+kind);
  const available=tasks.filter(t=>(t.format==='video_script')===(kind==='video'));
  const task=available.find(t=>t.id===picked)??available[0],taskId=task?.id??'';
  const [state,setState]=useState<CreativeState>(empty),[referenceId,setReference]=useState(''),[materialIds,setMaterials]=useState<string[]>([]);
  const [draft,setDraft]=useState<CreativeDraft|null>(null),[output,setOutput]=useState<Asset|null>(null);
  const [editedPlan,setEditedPlan]=useState<CreativePlan|null>(null);
  const [candidates,setCandidates]=useState<CreativeSearchResult[]>([]);
  const [query,setQuery]=useState(''),[sourceUrl,setSourceUrl]=useState('');
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [checks,setChecks]=useState<string[]>([]),[note,setNote]=useState('');
  const generation=useRef(0), lock=useRef(false);
  const noun=kind==='video'?'视频':'图片';
  useEffect(()=>{
    const ticket=++generation.current;setState(empty);setCandidates([]);setEditedPlan(null);setDraft(null);setOutput(null);setReference('');setMaterials([]);setChecks([]);setNote('');setQuery(task?.topic??'');setError('');setNotice('');setSourceUrl('');
    if(!taskId)return;
    setBusy('正在读取任务创作记录…');
    window.gravity.creative.state(taskId,kind).then(s=>{if(ticket!==generation.current)return;setState(s);const d=s.drafts.at(-1);if(d){setDraft(d);setReference(d.referenceId??'');setMaterials(d.materialIds);setOutput(s.outputs.find(o=>o.tags?.includes('brief:'+d.id))??null);}}).catch(e=>{if(ticket===generation.current)setError(referenceError(e));}).finally(()=>{if(ticket===generation.current)setBusy('');});
    return()=>{generation.current++;};
  },[taskId,kind]);
  async function run(label:string,action:()=>Promise<void>){if(lock.current)return;lock.current=true;const ticket=generation.current;setBusy(label);setError('');setNotice('');try{await action();}catch(e){if(ticket===generation.current)setError(referenceError(e));}finally{lock.current=false;if(ticket===generation.current)setBusy('');}}
  const live=()=>{const ticket=generation.current;return()=>ticket===generation.current;};
  const invalidate=()=>{setEditedPlan(null);setDraft(null);setOutput(null);setChecks([]);setNote('');};
  async function refresh(){const current=live();const s=await window.gravity.creative.state(taskId,kind);if(current())setState(s);return s;}
  async function fetchReference(url:string,title='') { const current=live();const id=await window.gravity.creative.fetchReference(taskId,kind,url,title);if(!current())return;await refresh();if(current()){setReference(id);invalidate();setNotice('参考原文件已保存，可以开始拆解。');} }
  const plan=editedPlan??draft?.plan;
  const analyzed=!!draft&&draft.referenceId===referenceId&&JSON.stringify(draft.materialIds)===JSON.stringify(materialIds);
  const review=output?state.reviews.filter(r=>{try{return JSON.parse(r.body??'{}').outputId===output.id;}catch{return false;}}).sort((a,b)=>b.createdAt-a.createdAt)[0]:null;
  const reviewInfo=review?JSON.parse(review.body??'{}'):null;
  const ref=state.references.find(a=>a.id===referenceId);
  const shown=state.references.filter(a=>!query.trim()||query.toLowerCase().split(/\s+/).some(q=>(a.title+' '+(a.body??'')).toLowerCase().includes(q)));
  const preview=(asset:Asset)=>playbackReference(asset)?<><p>网页播放画面采样，不含声音与连续动作。</p><CreativeImageGallery files={playbackReference(asset)!.frames.map(f=>f.filePath)} title={asset.title}/></>:asset.filePath?(asset.type==='video'?<OpenInPlayer filePath={asset.filePath} label="打开视频预览"/>:<CreativeImageGallery files={creativeOutputFiles(asset)} title={asset.title}/>):<p>仅有链接，需要导入实际文件才能拆解。</p>;
  return <section className="reference-creative" aria-label={`${noun}参考创作`}>
    <header><h2>先借鉴，再用自己的素材创作</h2><p>选任务 → 找参考 → 拆解 → 生成{noun} → 验收</p></header>
    {(busy||notice||error)&&<div className="reference-creative-feedback">{busy&&<p role="status">{busy}</p>}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}</div>}
    <WorkshopTaskSelect tasks={available} value={taskId} onChange={setPicked} disabled={!!busy} label={`${noun}所属任务`}/>
    {!task?<p>先在文案创作中创建对应任务，再开始参考创作。</p>:<>
    <fieldset disabled={!!busy}>
      <legend>找参考</legend>
      <div className="reference-creative-search"><Input aria-label="参考关键词" value={query} maxLength={150} onChange={e=>setQuery(e.target.value)}/><Button disabled={!query.trim()} onClick={()=>void run('正在搜索真实参考来源…',async()=>{const current=live();const result=await window.gravity.creative.discover(taskId,kind,query);if(current()){setCandidates(result);setNotice(result.length?'已找到候选。请选择主题和表达适合的作品，读取原媒体后拆解。':'没有找到候选，请缩短或更换关键词。');}})}>搜索参考</Button><Button variant="outline" disabled={!query.trim()} onClick={()=>void run('正在打开平台搜索…',()=>window.gravity.creative.search(taskId,kind,query))}>打开平台参考窗口</Button></div>
      <p>用 3 至 5 个关键词搜索参考，结果来自真实网页。选择候选后读取原媒体；仅有标题或封面的视频不能进入拆解。平台搜索与原作品均在 Gravity 参考窗口打开。</p>
      {candidates.length>0&&<ol className="reference-creative-candidates" aria-label="搜索到的参考">{candidates.map(candidate=><li key={candidate.url}><div><strong>{candidate.title}</strong><small>{candidate.url}</small><p>{candidate.snippet}</p></div><Button variant="outline" onClick={()=>void run('正在打开参考作品…',()=>window.gravity.creative.openReference(taskId,kind,candidate.url))}>在 App 内查看</Button><Button variant="outline" onClick={()=>void run('正在读取参考原媒体…',()=>fetchReference(candidate.url,candidate.title))}>读取原文件用于分析</Button></li>)}</ol>}
      <label htmlFor={`reference-choice-${kind}`}>参考库作品</label><select id={`reference-choice-${kind}`} value={referenceId} onChange={e=>{setReference(e.target.value);invalidate();}}><option value="">选择参考{noun}</option>{[...shown,...(ref&&!shown.includes(ref)?[ref]:[])].map(a=><option key={a.id} value={a.id}>{a.title}{!a.filePath?'（缺少原文件）':''}</option>)}</select>
      {!shown.length&&!ref&&<p>没有匹配的参考。可缩短关键词，或从平台找到后导入。</p>}
      <label htmlFor={`reference-url-${kind}`}>参考网页或媒体链接</label><div className="reference-creative-search"><Input id={`reference-url-${kind}`} value={sourceUrl} onChange={e=>setSourceUrl(e.target.value)} placeholder="https://…"/><Button disabled={!sourceUrl.trim()} onClick={()=>void run('正在读取参考原媒体…',()=>fetchReference(sourceUrl))}>从链接读取</Button><Button variant="outline" onClick={()=>void run('正在导入参考文件…',async()=>{const current=live();const id=await window.gravity.creative.import(taskId,kind,sourceUrl);if(!current()||!id)return;await refresh();if(current()){setReference(id);invalidate();setQuery('');}})}>导入参考{noun}</Button></div>
      {ref&&<details><summary>查看所选参考与来源</summary><p>{ref.sourceMeta?.platformUrl||'本机导入，未填写来源链接'}</p>{preview(ref)}</details>}
    </fieldset>
    <fieldset disabled={!!busy}>
      <legend>选择自己的素材</legend><p>最多 {CREATIVE_MATERIAL_POOL_LIMIT} 份输入素材，与成品张数无关，可筛选、组合使用。会实际读取素材画面，制作单说明选中素材的用途；参考作品不会混入成品。缺少素材时请先到素材库添加。</p>
      <div className="reference-creative-materials">{state.materials.map(a=><label key={a.id}><input type="checkbox" checked={materialIds.includes(a.id)} disabled={!materialIds.includes(a.id)&&materialIds.length>=CREATIVE_MATERIAL_POOL_LIMIT} onChange={e=>{setMaterials(ids=>e.target.checked?[...ids,a.id]:ids.filter(id=>id!==a.id));invalidate();}}/><span>{a.title}<small>{a.type==='video'?'视频':'图片'}</small></span></label>)}</div>
      {!state.materials.length&&<p>当前没有可用的自有图片或视频。</p>}
      <Button disabled={(!ref?.filePath&&!(ref&&playbackReference(ref)))||!materialIds.length} onClick={()=>void run('正在读取实际画面、拆解参考并编排自有素材…',async()=>{const current=live();const d=await window.gravity.creative.analyze(taskId,kind,referenceId,materialIds);if(current()){setDraft(d);setEditedPlan(null);setOutput(null);setChecks([]);setNotice('拆解已保存。请检查素材对应关系后生成。');}})}>{analyzed?'重新拆解并制作新方案':'拆解参考并编排素材'}</Button>
      <p>拆解会调用已配置的视觉分析与文案服务；参考视频按时间采样，不分析原音频。</p>
    </fieldset>
    {analyzed&&draft&&plan&&<section className="reference-creative-brief"><h3>参考拆解与制作单</h3><dl>{Object.entries({hook:kind==='video'?'开头':'视觉焦点',composition:kind==='video'?'镜头':'构图',rhythm:kind==='video'?'可见节奏':'文字层级',selling:'卖点展示',limits:'读取局限'}).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{draft.analysis?.[key as 'hook'|'composition'|'rhythm'|'selling'|'limits']}</dd></div>)}</dl>
      <details><summary>查看画面证据</summary><ul>{draft.analysis?.evidence.map((e,i)=><li key={i}>{e}</li>)}</ul></details>
      {kind==='video'&&<label>视频画幅<select aria-label="视频画幅" disabled={!!busy} value={plan.aspect??'portrait'} onChange={e=>{setEditedPlan({...plan,aspect:e.target.value as 'portrait'|'square'});setOutput(null);setChecks([]);}}><option value="portrait">竖屏 9:16</option><option value="square">方形 1:1（适合截图演示）</option></select></label>}
      <label>发布标题<Input aria-label="发布标题" disabled={!!busy} maxLength={60} value={plan.title} onChange={e=>{setEditedPlan({...plan,title:e.target.value});setOutput(null);setChecks([]);}}/></label>
      <label>发布配文<Textarea aria-label="发布配文" disabled={!!busy} maxLength={1500} value={plan.body} onChange={e=>{setEditedPlan({...plan,body:e.target.value});setOutput(null);setChecks([]);}}/></label>
      <ol className="reference-creative-shots">{plan.shots.map((s,i)=><li key={i}><label>素材取景<select aria-label={`素材取景 ${i+1}`} disabled={!!busy} value={s.framing??'full'} onChange={e=>{setEditedPlan({...plan,shots:plan.shots.map((v,n)=>n===i?{...v,framing:e.target.value as 'full'|'top'|'middle'}:v)});setOutput(null);setChecks([]);}}><option value="full">完整画面</option><option value="top">顶部重点（前 1/3，局部截图）</option><option value="middle">中部重点（中间 1/3，局部截图）</option></select></label><label>画面标题<Input aria-label={`画面标题 ${i+1}`} disabled={!!busy} maxLength={24} value={s.heading} onChange={e=>{setEditedPlan({...plan,shots:plan.shots.map((v,n)=>n===i?{...v,heading:e.target.value}:v)});setOutput(null);setChecks([]);}}/></label>{kind==='video'&&<small> · 计划 {s.durationSec} 秒（不足配音时长时延长）</small>}<label>辅助文案<Input aria-label={`辅助文案 ${i+1}`} disabled={!!busy} maxLength={52} value={s.caption} onChange={e=>{setEditedPlan({...plan,shots:plan.shots.map((v,n)=>n===i?{...v,caption:e.target.value}:v)});setOutput(null);setChecks([]);}}/></label>{kind==='video'&&<label>配音<Textarea aria-label={`配音 ${i+1}`} disabled={!!busy} maxLength={80} value={s.narration} onChange={e=>{setEditedPlan({...plan,shots:plan.shots.map((v,n)=>n===i?{...v,narration:e.target.value}:v)});setOutput(null);setChecks([]);}}/></label>}<small>素材：{state.materials.find(a=>a.id===s.assetId)?.title??s.assetId} · {s.reason}</small></li>)}</ol>
      {editedPlan&&<><p>制作单有未保存的修改，请先保存再生成。</p><Button disabled={!!busy} variant="outline" onClick={()=>void run('正在保存修订制作单…',async()=>{const current=live();const next=await window.gravity.creative.revise(taskId,kind,draft.id,editedPlan);if(current()){setDraft(next);setEditedPlan(null);setOutput(null);}})}>保存修改后的制作单</Button></>}
      <Button disabled={!!busy||!!output||!!editedPlan} onClick={()=>void run(`正在用自有素材生成${noun}，请保持应用开启…`,async()=>{const current=live();const o=await window.gravity.creative.render(taskId,kind,draft.id);if(current()){setOutput(o);setChecks([]);setNotice('作品已保存，等待预览验收。');onGenerated?.();}})}>按制作单生成{noun}</Button>
      <p>{kind==='video'?'真实素材剪辑与配音，实际时长随脚本变化；制作消耗视频额度。':'真实素材排版，中文文字单独排字；此路径不调用模型重绘产品。'}</p>
    </section>}
    {output&&analyzed&&<section className="reference-creative-review"><h3>预览与验收</h3>{reviewInfo&&<p role="status">上次验收：{reviewInfo.accepted?'通过':'需要修改'}{reviewInfo.note?' · '+reviewInfo.note:''}</p>}{preview(output)}<fieldset disabled={!!busy}><legend>检查本次作品</legend>{Object.entries(checklist).map(([id,label])=><label key={id}><input type="checkbox" checked={checks.includes(id)} onChange={e=>setChecks(items=>e.target.checked?[...items,id]:items.filter(v=>v!==id))}/>{label}</label>)}<Textarea aria-label="验收意见" value={note} maxLength={2000} onChange={e=>setNote(e.target.value)} placeholder="需要修改时，请指出具体镜头、文字或画面问题。"/><div className="reference-creative-actions"><Button disabled={checks.length!==4} onClick={()=>void run('正在保存验收结果…',async()=>{const current=live();await window.gravity.creative.review(taskId,kind,output.id,true,note,checks);if(current()){await refresh();setNotice('验收通过，作品已关联任务，尚未发布。');onGenerated?.();onOpenTask?.(taskId);}})}>验收通过，关联任务</Button><Button variant="outline" disabled={!note.trim()} onClick={()=>void run('正在记录修改意见…',async()=>{const current=live();await window.gravity.creative.review(taskId,kind,output.id,false,note,checks);if(current()){await refresh();setNotice('问题已记录，作品保留。请调整素材后重新拆解生成。');}})}>记录问题，暂不采用</Button></div></fieldset></section>}
    </>}
  </section>;
}
