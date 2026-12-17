import CreativeImageGallery,{creativeOutputFiles} from '../../images/CreativeImageGallery';
import CreativeOutputFeedback from '../feedback/CreativeOutputFeedback';
import CreativeDraftPreview from '../drafts/CreativeDraftPreview';
import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import CreativeMaterialPicker from '../../assets/CreativeMaterialPicker';
import GuidedVideoPanel from '../../video/guided/GuidedVideoPanel';
import CreativeWorksPanel, {WorkChoiceView} from '../../assets/CreativeWorksPanel';
import { HotEvidenceView } from '../planning/CreativeHotlistPanel';
import { useEffect, useRef, useState } from 'react';
import type { Asset, CreativeKind, PlanTask, CreativeWorkChoice } from '@gravity/core';
import type { CreativeState } from '../../../../../../main/media/reference/referenceCreative';
import type { MediaJob } from '../../../../../../main/media/usage/mediaQueue';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/fileUrl';
import WorkshopTaskSelect from '../tasks/WorkshopTaskSelect';
import OpenInPlayer from '../../generation/OpenInPlayer';
import ReferenceCreativePanel from '../../video/reference/ReferenceCreativePanel';
import CreativeTrialPlan from '../planning/CreativeTrialPlan';
import CreativePlanEditor from '../planning/CreativePlanEditor';
import CreativeReflection from '../feedback/CreativeReflection';
import CreativeConversationPanel from './CreativeConversationPanel';
import { useWorkshopMemory } from '../tasks/useWorkshopMemory';
import '../../video/reference/reference-creative.css';

export default function AssistedCreativePanel(props:{sourceVariant?:import('@gravity/core').ContentVariant;kind:CreativeKind;tasks:PlanTask[];onGenerated?:()=>void;onOpenTask?:(id:string, videoPath?:string)=>void}) {
 const [materials,setMaterials]=useState(false);
 if(props.kind==='video'&&!materials)return <GuidedVideoPanel {...props} onMaterials={()=>setMaterials(true)}/>;
 return <>{props.kind==='video'&&<Button variant="ghost" onClick={()=>setMaterials(false)}>返回参考视频引导</Button>}<MaterialCreativePanel {...props}/></>;
}

const empty:CreativeState={references:[],materials:[],drafts:[],outputs:[],reviews:[]};
function MaterialCreativePanel({kind,tasks,onGenerated,onOpenTask}:{kind:CreativeKind;tasks:PlanTask[];onGenerated?:()=>void;onOpenTask?:(id:string, videoPath?:string)=>void}){
 const [,setMode]=useWorkshopMemory('mode');
 const [picked,setPicked]=useWorkshopMemory('task:'+kind),available=tasks.filter(t=>(t.format==='video_script')===(kind==='video'));
 const task=available.find(t=>t.id===picked)??available[0],taskId=task?.id??'',noun=kind==='image'?'图片':'视频';
 const [state,setState]=useState<CreativeState>(empty),[jobs,setJobs]=useState<MediaJob[]>([]),[error,setError]=useState(''),[sending,setSending]=useState(false),[advanced,setAdvanced]=useState(false),[editingGuide,setEditingGuide]=useState(false);
 const [workChoice,setWorkChoice]=useState<CreativeWorkChoice>();
 const [facts,setFacts]=useState(false),[seen,setSeen]=useState(false),[note,setNote]=useState('');
 const epoch=useRef(0),lock=useRef(false),lastJobs=useRef('');
 const latest=jobs.at(-1),active=jobs.find(j=>['queued','running'].includes(j.state));
 const draft=state.drafts.at(-1),output=draft?state.outputs.find(o=>o.tags?.includes('brief:'+draft.id)):undefined;
 const selectedMaterials=state.selectedMaterialIds??state.materials.filter(a=>a.taskId===taskId).map(a=>a.id).slice(0,CREATIVE_MATERIAL_POOL_LIMIT);
 const changedMaterials=!!draft&&(JSON.stringify(state.selectedMaterialIds)!==JSON.stringify(draft.materialSelection)||JSON.stringify(state.selectedDocumentIds??[])!==JSON.stringify(draft.documentSelection??[]));
 const changedDelivery=kind==='image'&&!!draft&&!!state.imageBrief&&(draft.plan.imageDelivery?.count!==state.imageBrief.count||draft.plan.imageDelivery?.cover!==state.imageBrief.cover||draft.plan.shots.length!==state.imageBrief.count);
 const changedWork=!!draft&&JSON.stringify(workChoice)!==JSON.stringify(draft.workChoice);
 const review=output?state.reviews.filter(r=>{try{return JSON.parse(r.body??'{}').outputId===output.id;}catch{return false;}}).sort((a,b)=>b.createdAt-a.createdAt)[0]:undefined;
 const reviewInfo=review?JSON.parse(review.body??'{}'):undefined;
 const blocked=latest&&!active&&['failed','partial','paused','interrupted'].includes(latest.state);
 const failedAction=latest?.pages[0]?.input.action;
 const recoveryTitle=failedAction==='prepare'?'制作方案还没准备完成':failedAction==='render'?`${noun}制作尚未完成`:'上次创作尚未完成';
 const recoveryButton=failedAction==='prepare'?'重试方案准备':failedAction==='render'?`继续制作${noun}`:'继续未完成的步骤';
 const recoveryHint=failedAction==='prepare'?'已确认的想法和素材会保留，已完成的素材分析会复用。重试可能消耗模型额度。':failedAction==='render'?(kind==='video'&&draft?.guidance?.presence!=='hands'?'保留已有方案和已保存的配音，仅重试尚未完成的制作；可能消耗服务额度。':'保留已有方案和素材，仅重试尚未完成的制作。'):'已有结果会保留，仅重试尚未完成的步骤；可能消耗服务额度。';
 const failureMessage=latest?.message||latest?.pages[0]?.result?.error||'上次制作中断，已保存的部分还在。';
 const legacyFailure=['拆解或制作单字段不完整，请重新生成','制作单镜头或版式无效'].includes(failureMessage);

 const ref=draft?state.references.find(r=>r.id===draft.referenceId):undefined;
 async function reload(ticket=epoch.current){const [next,nextJobs]=await Promise.all([window.gravity.creative.state(taskId,kind),window.gravity.creative.jobs(taskId,kind)]);if(ticket===epoch.current){setState(next);setJobs(nextJobs.sort((a,b)=>a.createdAt-b.createdAt));}return {next,nextJobs};}
 useEffect(()=>{
  const ticket=++epoch.current;setState(empty);setWorkChoice(undefined);setEditingGuide(false);setJobs([]);setError('');setAdvanced(false);setFacts(false);setSeen(false);setNote('');lastJobs.current='';
  if(!taskId)return;
  void reload(ticket).catch(e=>{if(ticket===epoch.current)setError(String(e.message??e));}).finally(()=>{if(ticket===epoch.current)setSending(false);});
  // 后台工作不绑定组件生命周期，回到本页从持久化队列恢复。
  const timer=setInterval(()=>void window.gravity.creative.jobs(taskId,kind).then(next=>{
   if(ticket!==epoch.current)return;
   const signature=JSON.stringify(next.map(j=>[j.id,j.state,j.updatedAt,j.message]));
   setJobs(next.sort((a,b)=>a.createdAt-b.createdAt));
   if(signature!==lastJobs.current){lastJobs.current=signature;void reload(ticket).catch(e=>{if(ticket===epoch.current)setError(String(e.message??e));});}
  }).catch(e=>{if(ticket===epoch.current)setError(String(e.message??e));}),2000);
  return()=>{clearInterval(timer);epoch.current++;};
 },[taskId,kind]);
 useEffect(()=>{setFacts(false);setSeen(false);setNote('');},[output?.id]);
 async function run(work:()=>Promise<void>){if(lock.current)return;lock.current=true;const ticket=epoch.current;setSending(true);setError('');try{await work();if(ticket===epoch.current)await reload(ticket);}catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;if(ticket===epoch.current)setSending(false);}}
 async function saveChange(work:()=>Promise<unknown>){if(lock.current)throw Error('请等待当前步骤完成');lock.current=true;const ticket=epoch.current;setSending(true);try{await work();if(ticket===epoch.current)await reload(ticket);}finally{lock.current=false;if(ticket===epoch.current)setSending(false);}}
 const disabled=sending||!!active;
 const start=(action:'prepare'|'render')=>void run(async()=>{await window.gravity.creative.start(taskId,kind,action,action==='render'?draft?.id:undefined);});
 const thumb=(a:Asset|undefined)=>a?.filePath?(a.type==='video'?<div className="assisted-video-material">视频素材 · {a.title}</div>:<img loading="lazy" src={fileUrl(a.filePath)} alt={a.title}/>):null;
 return <section className="reference-creative assisted-creative" aria-label={`${noun}省心创作`}>
  <header><h2>从你的想法，一步步做到成品</h2><p>确认想法和素材，就能准备方案。参考作品可按需选择。</p></header>
  <WorkshopTaskSelect tasks={available} value={taskId} onChange={id=>setPicked(id)} disabled={disabled} label={`${noun}所属任务`}/><small>切换任务只查看已保存内容，不会自动调用创作服务。</small>
  {!task?<p>先创建一个{noun}任务，再来制作。</p>:<>
   {(active||blocked||error)&&<div className="reference-creative-feedback">
    {active&&<><p role="status">{active.message||'正在准备创作，请稍候…'}</p><small>可以去其他页面。关闭应用会暂停；回来后可继续，已有结果会保留。</small></>}
    {error&&<p role="alert">{error}</p>}
    {blocked&&<><h3>{recoveryTitle}</h3><p role="alert">{legacyFailure?'上次返回的内容未通过检查。重试后会自动核对具体问题，并尝试修正一次。':failureMessage}</p><Button disabled={sending} onClick={()=>void run(async()=>{await window.gravity.creative.resume(taskId,kind,latest.id);})}>{recoveryButton}</Button><p>{recoveryHint}</p></>}
   </div>}
   {(state.topicEvidence||state.legacyHotEvidence||state.legacyHotError)&&<details className="assisted-evidence"><summary>创作依据 · 本任务采用的选题来源</summary>
    {state.topicEvidence&&<><p>{state.topicEvidence.direction.summary}</p><p>{state.topicEvidence.reason}</p>{state.topicEvidence.snapshot&&<><p>{state.topicEvidence.snapshot.sourceName} · 记录于 {new Date(state.topicEvidence.snapshot.fetchedAt).toLocaleString()}。仅说明选题当时的趋势，不代表作品效果。</p>{state.topicEvidence.snapshot.items.map(i=><p key={i.id}><a href={i.url} target="_blank" rel="noreferrer">{i.title}</a></p>)}</>}{state.topicEvidence.sources?.map(x=><p key={x.id}><a href={x.url} target="_blank" rel="noreferrer">{x.title}</a> · 公开搜索线索，非榜单排名</p>)}</>}
    {state.legacyHotEvidence&&<HotEvidenceView evidence={state.legacyHotEvidence}/>}{state.legacyHotError&&<p>{state.legacyHotError}</p>}
    {(state.legacyHotEvidence||state.legacyHotError)&&<Button variant="ghost" disabled={disabled} onClick={()=>void run(async()=>{await window.gravity.creative.hotSelect(taskId,kind,null);})}>取消本次榜单关联</Button>}
   </details>}
   {(!state.guidance||editingGuide)&&!active&&<CreativeConversationPanel key={taskId+':'+kind+':'+String(editingGuide)} taskId={taskId} kind={kind} disabled={disabled} onConfirmed={async()=>{const ticket=epoch.current;await reload(ticket);if(ticket===epoch.current)setEditingGuide(false);}}/>}
   {state.guidance&&!editingGuide&&<section><h3>已确认：{state.guidance.purpose==='account'?'起号与持续创作':'产品宣传'} · {({douyin:'抖音',xiaohongshu:'小红书',zhihu:'知乎',bilibili:'B站'})[state.guidance.platform]}</h3><p>{state.guidance.goal}</p><Button variant="outline" disabled={disabled} onClick={()=>setEditingGuide(true)}>调整创作方向</Button><p>调整后重新准备方案，已有成品保留。</p></section>}
   {!draft&&state.guidance&&!editingGuide&&!active&&<section className="assisted-intro"><h3>先看看这次怎么做</h3><p>{workChoice?'结合选定参考和自己的素材准备方案。':'根据任务目标和自己的素材准备方案，无需先找参考作品。'}确认方案后才开始制作。</p><Button disabled={disabled||!selectedMaterials.length} onClick={()=>start('prepare')}>帮我准备方案</Button><p>{selectedMaterials.length?(workChoice?'将读取选定参考、分析自己的素材并准备文案。':'将分析自己的素材并准备文案，不调用参考搜索。'):'请先从下方素材库关联图片、视频或文档页面。'}</p></section>}
   {state.guidance&&!editingGuide&&<details><summary>{workChoice?'参考作品（可选）· 已选择':'参考作品（可选）'}</summary><CreativeWorksPanel key={taskId+':'+kind+':'+JSON.stringify(state.guidance)} taskId={taskId} kind={kind} guidance={state.guidance} disabled={disabled} onSelected={setWorkChoice}/></details>}
   {draft&&!editingGuide&&state.guidance&&<>
    <section className="assisted-proposal"><div className="assisted-title"><h3>{output?'本次制作方案':'推荐方案'}</h3><Button variant="ghost" disabled={disabled||!state.guidance||editingGuide||!selectedMaterials.length} onClick={()=>start('prepare')}>换个方案</Button></div>
     {changedMaterials&&<p role="status">关联素材已更新，请重新准备方案；旧方案和成品仍保留。</p>}
     {changedWork&&<p role="status">参考作品或借鉴部分已更新，请点击“换个方案”重新准备；此处保留的是之前的版本。</p>}
     {kind==='image'&&state.imageBrief&&<p>本次交付：{state.imageBrief.count} 张独立图片{state.imageBrief.cover?'，第 1 张为封面':''}。</p>}{changedDelivery&&<p role="alert">旧方案未满足张数或封面要求，请点击“换个方案”重新准备，旧成品保留。</p>}<h4>{draft.plan.title}</h4><p>{draft.plan.body}</p>{state.guidance&&JSON.stringify(state.guidance)!==JSON.stringify(draft.guidance)&&<p role="status">创作方向已更新，请重新准备方案；此处保留的是之前的版本。</p>}
     {kind==='image'&&!output&&<CreativeDraftPreview taskId={taskId} draftId={draft.id} title={draft.plan.title}/>}
     <details open={kind==='video'}><summary>查看采用的原素材 · {draft.plan.shots.length} 个画面</summary><div className="assisted-story">{draft.plan.shots.map((shot,i)=><article key={i}>{thumb(state.materials.find(a=>a.id===shot.assetId))}<div><strong>{shot.role==='cover'?'封面':kind==='image'&&draft.plan.imageDelivery?`第 ${i+1} 张`:i===0?'开头':`画面 ${i+1}`} · {shot.heading}</strong><p>{shot.caption}</p></div></article>)}</div></details>
     {kind==='video'&&<p>图片素材会按比例安排展示；想改运动或看看取景，可展开下方“只调整某个画面”。</p>}
     <CreativePlanEditor key={draft.id} plan={draft.plan} kind={kind} materials={state.materials} disabled={disabled} onSave={plan=>saveChange(()=>window.gravity.creative.revise(taskId,kind,draft.id,plan))}/>
     {!!draft.automationNotes?.length&&<ul className="assisted-adjustments">{draft.automationNotes.map((n,i)=><li key={i}>{n}</li>)}</ul>}
     <details className="assisted-evidence"><summary>为什么这样做 · 查看创作依据</summary>
      {draft.hotEvidence&&<HotEvidenceView evidence={draft.hotEvidence}/>}
      <p><strong>{draft.mode==='original'?'自主创作 · 根据任务和自己的素材编排':'参考创作 · 热度未验证'}</strong></p>
      {draft.workChoice&&<WorkChoiceView choice={draft.workChoice}/>}
      <p>{draft.recommendationReason??(draft.mode==='original'?'根据任务目标、自有素材和所选文档准备。':'根据任务与参考画面准备；未提供平台热度数据。')}</p>
      {draft.analysis&&<><p>搜索顺序不代表热度。视频仅分析采样画面，不代表已分析完整运镜、音乐或对白。</p><p>{ref?.title??'参考原文件'}</p>{ref?.filePath&&thumb(ref)}<p>{ref?.sourceMeta?.platformUrl??'本机导入参考'}</p><p>{draft.analysis.hook}</p><p>{draft.analysis.composition}</p><p>{draft.analysis.rhythm}</p><p>{draft.analysis.selling}</p><ul>{draft.analysis.evidence.map((s,i)=><li key={i}>{s}</li>)}</ul><p>读取局限：{draft.analysis.limits}</p></>}
      <ul>{draft.plan.shots.map((s,i)=><li key={i}>{s.heading}：{s.reason}</li>)}</ul>
     </details>

     {!output&&<div className="assisted-start"><Button disabled={disabled||editingGuide||changedDelivery||changedWork||changedMaterials||!!state.guidance&&JSON.stringify(state.guidance)!==JSON.stringify(draft.guidance)} onClick={()=>start('render')}>就按这个方案制作{noun}</Button><p>{kind==='video'?(draft.guidance?.presence==='hands'?'制作无配音视频，计入视频额度。':'会使用合成配音服务并计入视频额度；不会克隆你的声音。'):'使用自己的素材排版。'} 制作前会检查文字是否放得下。</p></div>}
    </section>
    {output&&<section className="assisted-output"><h3>{task.status==='published'?'已发布的成品':reviewInfo?.accepted?'已采用，尚未发布':'成品已保存，请看一遍'}</h3>
     <div className="creative-result-workspace"><div><CreativeOutputPreview key={output.id} output={output} kind={kind}/></div>{!reviewInfo?.accepted&&<CreativeOutputFeedback key={output.id} kind={kind} disabled={disabled} hasVoice={draft.guidance?.presence!=='hands'} onSubmit={feedback=>saveChange(async()=>{await window.gravity.creative.review(taskId,kind,output.id,false,feedback,[]);await window.gravity.creative.start(taskId,kind,'prepare');})}/>}</div>
     <p>已完成素材一致性和排版溢出检查。事实是否准确、{kind==='video'?'配音是否自然、':''}表达是否吸引人，还需要你看过后确认。</p>
     {reviewInfo?.note&&<p>上次意见：{reviewInfo.note}</p>}
     {!reviewInfo?.accepted&&<><label><input type="checkbox" checked={facts} onChange={e=>setFacts(e.target.checked)}/>内容与真实资料或经历一致，没有虚构事实、身份或效果</label><label><input type="checkbox" checked={seen} onChange={e=>setSeen(e.target.checked)}/>{kind==='video'?'我已看完并听过，画面、文字和声音都合适':'我已查看，主体清楚、文字可读'}</label>
      <Button disabled={disabled||changedDelivery||!facts||!seen} onClick={()=>void run(async()=>{await window.gravity.creative.review(taskId,kind,output.id,true,note,draft.mode==='original'?['facts','visual','text']:['reference','facts','visual','text']);onGenerated?.();onOpenTask?.(taskId);})}>采用这版，关联任务</Button>
</>}
    </section>}
   </>}
   {state.guidance?.purpose==='account'&&reviewInfo?.accepted&&<section className="creative-next-steps"><h3>接下来，安排下一条内容</h3><p>这版已经采用。继续制作下一条，或等发布后再记录实际反馈。</p>
     <CreativeTrialPlan guidance={state.guidance} kind={kind} topic={task.topic} disabled={disabled} onAdded={()=>onGenerated?.()}/>
     {task.status==='published'&&<CreativeReflection key={taskId} taskId={taskId} topic={task.topic} guidance={state.guidance} onCreated={(id,platform)=>{const mode=platform==='douyin'?'video':'image';const key='gravity:workshop:task:'+mode;localStorage.setItem(key,id);window.dispatchEvent(new CustomEvent('gravity:workshop-memory-changed',{detail:key}));setMode(mode);if(mode===kind)setPicked(id);onGenerated?.();}} saved={state.reflection} disabled={disabled} onSave={note=>saveChange(()=>window.gravity.creative.saveReflection(taskId,kind,note))}/>}
   </section>}
   <CreativeMaterialPicker key={taskId+kind} assets={state.materials} selected={selectedMaterials} disabled={disabled} documentConfig={{taskId,kind,documents:state.documents??[],selected:state.selectedDocumentIds??[]}} onSave={(ids,docs)=>saveChange(()=>window.gravity.creative.selectMaterials(taskId,kind,ids,docs))} onUpload={()=>saveChange(()=>window.gravity.creative.importOwn(taskId,kind))}/>
   <details className="assisted-advanced" open={advanced} onToggle={e=>{const open=e.currentTarget.open;setAdvanced(open);if(!open)void reload().catch(e=>setError(String(e.message??e)));}}><summary>{draft?'调整方案、参考和素材':'调整参考和素材'}</summary>{advanced&&active&&<p>正在准备本次结果，完成后可以在这里调整。</p>}{advanced&&!active&&<ReferenceCreativePanel kind={kind} tasks={[task]} onGenerated={()=>{void reload();onGenerated?.();}} onOpenTask={onOpenTask}/>}</details>
  </>}
 </section>;
}

function CreativeOutputPreview({output,kind}:{output:Asset;kind:CreativeKind}){
 const [failed,setFailed]=useState(false);
 if(kind==='image')return <CreativeImageGallery files={creativeOutputFiles(output)} title={output.title}/>;
 let previewPath:string|undefined;
 try{const p=JSON.parse(output.body??'{}').previewPath;if(typeof p==='string'&&/[\\/]preview\.webm$/.test(p))previewPath=p;}catch{/* 旧成片通过系统播放器打开 */}
 return <div className="assisted-video-preview">{previewPath&&!failed?<video controls preload="metadata" src={fileUrl(previewPath)} aria-label="本次视频成品" onError={()=>setFailed(true)}/>:<p>成片已保存，可直接打开查看。</p>}<OpenInPlayer filePath={output.filePath!} label="打开完整视频"/></div>;
}
