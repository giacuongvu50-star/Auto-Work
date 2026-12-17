import {MEDIA_SERVICE_MESSAGES,productionStyles,videoResolutions,type ProductionStyle,type VideoResolution,isIndependentCreation} from '@gravity/core';
import ProductionDirectingEditor from './ProductionDirectingEditor';
import { useEffect, useRef, useState } from 'react';
import { blockingActionReview, productionProgress, sameReferenceRegion, videoIdeaSuggestions, videoIdeaPlaceholder, type VideoIdeaSuggestion, type ProductionStep, type Asset, type PlanTask, type ProductionWorkspace, type ProductionServices, type ReferenceRegion } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {trialRevisionSuggestions} from './trialRevisionSuggestions';
import {ProductionVoiceReview} from './ProductionVoiceReview';
import ProductionSpeechEditor from './ProductionSpeechEditor';
import TrialRevisionEditor from './TrialRevisionEditor';
import GuidedVideoPlayer from '../guided/GuidedVideoPlayer';
import { ReferenceRegionPicker } from '../reference/ReferenceRegionPicker';
import { taskVideoReferences } from '../reference/taskVideoReferences';
import {useWorkshopMemory} from '../../workspace/tasks/useWorkshopMemory';

type CreationMode='idea'|'reference';
interface CreativeDraft {scriptType?:'story'|'demo';style?:ProductionStyle;resolution?:VideoResolution;modelId?:'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video';intent:string;referenceId:string;duration:number;ratio:'9:16'|'16:9';region?:ReferenceRegion;mode?:CreationMode;ideaIntent?:string;referenceIntent?:string}
const DEFAULT_INTENT='复刻所选参考视频的效果。以原片实际机位、动作方向、人物走向、光影和声音为依据，不额外添加故事背景或未经确认的台词。';
const states:Record<string,string>={reference:'正在分析参考视频',script:'正在整理并核对分镜',compiling:'正在按所选模型适配分镜并准备素材',queued:'已排队',submitting:'正在提交',running:'正在生成',collecting:'正在接收结果',succeeded:'视频已生成',failed:'制作未完成',uncertain:'提交结果待核对',interrupted:'整理过程已中断'};
const reviews:Record<string,string>={pending:'正在等待效果核对',running:'正在快速核对画面、声音和水印（分析最多60秒）',close:'自动核对接近要求，仍请播放确认',different:'自动核对发现差异，请先查看具体问题',uncertain:'自动核对无法确定，请自行查看',unavailable:'自动效果核对未完成，请自行播放核对',not_required:'请播放核对效果'};
const steps:{id:ProductionStep;label:string}[]=[{id:'reference',label:'想法与参考'},{id:'plan',label:'核对分镜'},{id:'trial',label:'查看试片'},{id:'final',label:'完整片段'}];
function readableError(value:string){
 const messages:Record<string,string>={WAN_PROVIDER_BALANCE:'上次生成时，生成服务余额不足。这是上次失败记录，不代表当前余额。',MEDIA_PROVIDER_BALANCE:'上次提交遇到 MiniMax 计费问题，请核对当时使用的视频 Key 和账户资源。',MEDIA_PROVIDER_PAYMENT:'MiniMax 拒绝了本次计费请求（HTTP 402），请核对视频 Key 的计费权限和账户状态。',MEDIA_PROVIDER_MODEL:'MiniMax 当前 Key 未开通所选模型，请核对模型权限。',QUOTA_EXHAUSTED:'当前生成额度不足，请查看订阅与账单。',MEDIA_SUBMISSION_UNKNOWN:'提交结果尚未确认，请核对已有任务，不要重新生成。',MEDIA_QUERY_FAILED:'暂时未查到结果，请继续查询已有任务。',MEDIA_SERVICE_NOT_READY:'生成服务暂不可用，请管理员检查连接或服务配置。',SCRIPT_NOT_ALIGNED:'分镜尚未通过核对，请修改要求后重新整理。'};
 if(messages[value])return messages[value];
 if(Object.hasOwn(MEDIA_SERVICE_MESSAGES,value))return MEDIA_SERVICE_MESSAGES[value];
 const plain=value.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'').replace(/^Error: /,'');
 return /^[A-Z][A-Z0-9_: -]+$/.test(plain)||/fetch failed|Failed to fetch|ECONN|timeout/i.test(plain)?'服务连接暂时中断，请重新读取进度；已有方案和视频会保留。':plain;
}
export default function ProductionVideoJourney({task,initial,onGenerated,onOpenTask,sourceVariant}:{sourceVariant?:import('@gravity/core').ContentVariant;task:PlanTask;initial:ProductionWorkspace;onGenerated?:()=>void;onOpenTask?:(id:string, videoPath?:string)=>void}) {
  const [directing,setDirecting]=useState(initial.preparation?.brief.directing);
  const [directingEdited,setDirectingEdited]=useState(false);
  const [now,setNow]=useState(Date.now);
  const [state,setState]=useState(initial),[references,setReferences]=useState<Asset[]>([]);
  const [expanded,setExpanded]=useState<{text:string;source:string;mode:CreationMode}|null>(null);
  const [expanding,setExpanding]=useState(false);
  const [expandError,setExpandError]=useState('');
  const [savedIntent,setSavedIntent]=useState(''),[pendingIdea,setPendingIdea]=useState<VideoIdeaSuggestion|null>(null);
  const ideas=videoIdeaSuggestions(task,savedIntent);
  const restored=initial.preparation;
  const [draftText,saveDraft]=useWorkshopMemory('production-draft:'+task.profileId+':'+task.id+(sourceVariant?':'+sourceVariant.id:''));
  const [draft]=useState(()=>{try{const d=JSON.parse(draftText);if(d.baseVersion!==(restored?.version??null)||typeof d.intent!=='string'||typeof d.referenceId!=='string'||!Number.isFinite(d.duration)||!['9:16','16:9'].includes(d.ratio))return null;if(d.mode!==undefined&&!['idea','reference'].includes(d.mode))return null;if(d.modelId!==undefined&&!['MiniMax-H3','MiniMax-H3-Lite','wan3.0-video'].includes(d.modelId))return null;return d as CreativeDraft;}catch{return null;}});
  const initialMode:CreationMode=draft?.mode??(draft?.referenceId||(restored?.referenceId&&!restored.inspirationOnly)?'reference':'idea');
  const scriptText=sourceVariant?[sourceVariant.title,sourceVariant.notes,sourceVariant.body,...sourceVariant.mediaPlan??[]].filter(Boolean).join('\n').slice(0,4000):'';
  const initialIntent=draft?.intent??restored?.brief.intent??scriptText;
  const [modelId,setModelId]=useState<'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video'>(draft?.modelId??(restored?(restored.brief.modelId??'MiniMax-H3'):'MiniMax-H3-Lite'));
  const [scriptType,setScriptType]=useState<'story'|'demo'>(draft?.scriptType??restored?.brief.scriptType??(restored?'demo':'story'));
  const [style,setStyle]=useState<ProductionStyle>(draft?.style??restored?.brief.style??productionStyles[0]);
  const resolutions=videoResolutions(modelId);
  const [preferredResolution,setResolution]=useState(draft?.resolution??restored?.brief.resolution);
  const resolution=preferredResolution&&resolutions.includes(preferredResolution)?preferredResolution:resolutions[0];
  const [services,setServices]=useState<ProductionServices|null>(null);
  const available=modelId==='wan3.0-video'?services?.wan.available===true:state.enabled;
  const [mode,setMode]=useState<CreationMode>(initialMode);
  const [ideaIntent,setIdeaIntent]=useState(typeof draft?.ideaIntent==='string'?draft.ideaIntent:initialMode==='idea'&&initialIntent!==DEFAULT_INTENT?initialIntent:'');
  const [referenceIntent,setReferenceIntent]=useState(typeof draft?.referenceIntent==='string'?draft.referenceIntent:initialMode==='reference'?initialIntent||DEFAULT_INTENT:DEFAULT_INTENT);
  const intent=mode==='idea'?ideaIntent:referenceIntent;
  const setIntent=mode==='idea'?setIdeaIntent:setReferenceIntent;
  const [referenceId,setReferenceId]=useState(draft?.referenceId??(restored?.inspirationOnly?'':restored?.referenceId??''));
  const [region,setRegion]=useState<ReferenceRegion|undefined>(draft?draft.region:restored?.brief.referenceRegion);
  const scriptDuration=Number(scriptText.match(/(?:完整片长|总时长|目标时长|成片时长|片长)[：:\s]*(\d{1,3})\s*秒/u)?.[1]);
  const scriptRatio=scriptText.match(/(?:画幅|比例|画面比例)[：:\s]*(9:16|16:9)/u)?.[1] as CreativeDraft['ratio']|undefined;
  const [duration,setDuration]=useState(draft?.duration??restored?.brief.duration??(scriptDuration>=5&&scriptDuration<=120?scriptDuration:24)),[ratio,setRatio]=useState<'9:16'|'16:9'>(draft?.ratio??restored?.brief.ratio??scriptRatio??'9:16');
  const [customDuration,setCustomDuration]=useState(![15,30,60].includes(duration));
  const [speechEdited,setSpeechEdited]=useState(false);
  const speechRequest=useRef({signature:'',key:crypto.randomUUID()});
  const [screenplayNote,setScreenplayNote]=useState('');
  const [editingTrial,setEditingTrial]=useState(false);
  const [finalReviewNote]=useWorkshopMemory(`video-review-note:${task.id}:${sourceVariant?.id??''}`);
  const [repairIndex,setRepairIndex]=useState(0),[repairNote,setRepairNote]=useState(finalReviewNote);
  const revisionRequest=useRef({signature:'',key:crypto.randomUUID()});
  const repairRequest=useRef({signature:'',key:crypto.randomUUID()});
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[accepted,setAccepted]=useState(false);
  const [view,setView]=useState<ProductionStep>(()=>productionProgress(initial).step);
  const heading=useRef<HTMLDivElement>(null);
  const alive=useRef(true),locked=useRef(false),requestKey=useRef(crypto.randomUUID());
  const preparation=state.preparation;
  useEffect(()=>setSpeechEdited(false),[preparation?.id]);
  const confirmedLines=preparation?.brief.confirmedSpeech??[];
  const hasConfirmedLines=confirmedLines.length>0||preparation?.brief.speechPolicy==='confirmed';
  const hasNoSpeech=preparation?.brief.audio==='silent'||preparation?.brief.speechPolicy==='none';
  const storyboardLines=hasConfirmedLines?confirmedLines:(preparation?.script?.speechDrafts??[]);
  const speechPending=directingEdited||speechEdited||(preparation?.scope!=='storyboard'&&!!preparation?.script?.speechDrafts?.length);
  const jobs=state.jobs.filter(j=>j.version===preparation?.version),trial=jobs.find(j=>j.kind==='trial'),final=jobs.find(j=>j.kind==='final');
  const active=state.jobs.some(j=>['queued','submitting','running','collecting','uncertain'].includes(j.status));
  const preparing=!!preparation&&['reference','script','compiling'].includes(preparation.status);
  useEffect(()=>{
    if(!active&&!preparing)return;
    setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),1000);
    return()=>clearInterval(timer);
  },[active,preparing]);
  const usedReferenceId=mode==='reference'?referenceId:'';
  const usedRegion=mode==='reference'?region:undefined;
  const creativeDirty=scriptType!==(preparation?.brief.scriptType??'demo')||style!==(preparation?.brief.style??productionStyles[0])||JSON.stringify(directing)!==JSON.stringify(preparation?.brief.directing)||!preparation||(mode==='reference'&&!referenceId)||intent.trim()!==preparation.brief.intent||usedReferenceId!==(preparation.inspirationOnly?'':preparation.referenceId??'')||duration!==preparation.brief.duration||ratio!==preparation.brief.ratio||!sameReferenceRegion(usedRegion,preparation.brief.referenceRegion);
  const dirty=creativeDirty||resolution!==(preparation?.brief.resolution??videoResolutions(preparation?.brief.modelId??modelId)[0])||modelId!==(preparation?.brief.modelId??'MiniMax-H3');
  const adaptingExisting=!!preparation?.script&&dirty&&!creativeDirty;
  const disabled=!!busy||active||preparing||expanding||directingEdited;
  const reference=references.find(a=>a.id===referenceId);
  useEffect(()=>{saveDraft(JSON.stringify({baseVersion:preparation?.version??null,modelId,scriptType,style,resolution,mode,ideaIntent,referenceIntent,intent,referenceId,region,duration,ratio}));},[preparation?.version,modelId,scriptType,style,resolution,mode,ideaIntent,referenceIntent,intent,referenceId,region,duration,ratio,saveDraft]);
  const progress=productionProgress(state);
  const nextStep=dirty&&preparation&&!active&&!preparing?'reference':progress.step;
  const title=nextStep==='reference'&&adaptingExisting?'分镜已定稿，可按所选模型重新适配':nextStep==='reference'&&dirty&&preparation?'要求已修改，下一步更新分镜':nextStep==='reference'&&!preparation&&mode==='reference'?'选择参考，说明想借鉴的效果':progress.title;
  function show(step:ProductionStep){setView(step);requestAnimationFrame(()=>{heading.current?.scrollIntoView({block:'start'});heading.current?.focus();});}
  async function refresh(){if(window.gravity.productionVideo.services){const nextServices=await window.gravity.productionVideo.services().catch(()=>null);if(alive.current)setServices(nextServices);}const next=await window.gravity.productionVideo.state(task.id);if(alive.current){setState(next);setError('');}}
  const seedIntent=useRef(!draft&&!restored);
  async function loadReferences(){const s=await window.gravity.creative.state(task.id,'video');if(!alive.current)return;const refs=taskVideoReferences(s.references,task);setSavedIntent(s.intent??'');if(seedIntent.current){seedIntent.current=false;setIdeaIntent(current=>current||s.intent||'');}setReferences(refs);setReferenceId(id=>id||refs[0]?.id||'');}
  useEffect(()=>{
    alive.current=true;
    if(window.gravity.productionVideo.services)void window.gravity.productionVideo.services().then(s=>{if(alive.current)setServices(s);}).catch(()=>{});
    void loadReferences().catch(e=>{if(alive.current)setError(String(e.message??e));});
    const offReferences=window.gravity.creative.onChanged?.(()=>void loadReferences().catch(()=>{}));
    let polling=false;
    const timer=setInterval(()=>{if(polling)return;polling=true;void refresh().catch(e=>{if(alive.current)setError(String(e.message??e));}).finally(()=>{polling=false;});},5000);
    return()=>{alive.current=false;clearInterval(timer);offReferences?.();};
  },[task.id]);
  useEffect(()=>{setView(progress.step);},[progress.step]);
  useEffect(()=>{const resume=(event:Event)=>{if((event as CustomEvent).detail?.taskId===task.id)show(nextStep);};window.addEventListener('gravity:continue-production',resume);return()=>window.removeEventListener('gravity:continue-production',resume);},[task.id,nextStep]);
  useEffect(()=>{window.dispatchEvent(new Event('gravity:production-progress'));},[preparation?.id,preparation?.status,trial?.id,trial?.status,trial?.delivered,final?.id,final?.status,final?.delivered]);
  useEffect(()=>setAccepted(false),[trial?.id,trial?.artifact?.sha256,dirty]);
  useEffect(()=>{if(preparation&&['failed','interrupted'].includes(preparation.status))requestKey.current=crypto.randomUUID();},[preparation?.id,preparation?.status]);
  async function act(label:string,fn:()=>Promise<unknown>){
    if(locked.current)return;locked.current=true;setBusy(label);setError('');
    try{await fn();if(alive.current){await refresh();onGenerated?.();}}
    catch(e){if(alive.current)setError(String((e as Error).message??e));}
    finally{locked.current=false;if(alive.current)setBusy('');}
  }
  function changed(){seedIntent.current=false;requestKey.current=crypto.randomUUID();setAccepted(false);}
  function useIdea(idea:VideoIdeaSuggestion){
    if(ideaIntent.trim()&&!ideas.some(item=>item.intent===ideaIntent.trim())){setPendingIdea(idea);return;}
    setIdeaIntent(idea.intent);setPendingIdea(null);changed();
  }
  function applyIdea(append:boolean){
    if(!pendingIdea)return;
    setIdeaIntent(append?ideaIntent.trim()+'\n\n'+pendingIdea.intent:pendingIdea.intent);setPendingIdea(null);changed();
  }
  function restore(){if(!preparation)return;setScriptType(preparation.brief.scriptType??'demo');setStyle(preparation.brief.style??productionStyles[0]);setResolution(preparation.brief.resolution);setModelId(preparation.brief.modelId??'MiniMax-H3');setMode(preparation.referenceId&&!preparation.inspirationOnly?'reference':'idea');(preparation.referenceId&&!preparation.inspirationOnly?setReferenceIntent:setIdeaIntent)(preparation.brief.intent);setReferenceId(preparation.referenceId??'');setRegion(preparation.brief.referenceRegion);setDuration(preparation.brief.duration);setCustomDuration(![15,30,60].includes(preparation.brief.duration));setPendingIdea(null);setRatio(preparation.brief.ratio);changed();show(progress.step);}
  async function importReference(){const id=await window.gravity.creative.import(task.id,'video','');if(id){await loadReferences();setReferenceId(id);setRegion(undefined);changed();}}
  function prepare(scope?:'screenplay'){void act(mode==='idea'?'正在根据想法整理分镜':'正在整理参考和分镜',async()=>{
    const result=await window.gravity.productionVideo.prepare(task.id,{...(usedReferenceId?{referenceId:usedReferenceId}:{}),scope:scope??'storyboard',requestKey:requestKey.current+(scope?':script':':full'),brief:{...(directing?{directing:{...directing,mode:mode==='reference'?'reference':directing.mode}}:{}),workflow:'studio',...(preparation&&preparation.brief.scriptType===undefined&&scriptType==='demo'?{}:{scriptType}),modelId,style,resolution,intent,speechPolicy:preparation?.brief.speechPolicy??'auto',revisions:preparation?.brief.revisions??[],duration,ratio,audio:preparation?.brief.audio??'native',confirmedSpeech:preparation&&scriptType!==(preparation.brief.scriptType??'demo')&&preparation.brief.speechPolicy==='auto'?[]:preparation?.brief.confirmedSpeech??[],...(usedRegion?{referenceRegion:usedRegion}:{})}});
    if(result.status==='failed')requestKey.current=crypto.randomUUID();
    if(alive.current)setView(result.status==='failed'?'reference':'plan');
  });}
  function output(job:NonNullable<typeof trial>){
    const actionBlocked=blockingActionReview(job.review?.report);
    const waiting=['queued','submitting','running','collecting'].includes(job.status);
    const elapsed=job.createdAt?Math.max(0,Math.floor((now-job.createdAt)/1000)):null;
    const asset=state.assets?.find(a=>a.tags?.includes('production-job:'+job.id));
    const reviewShots=preparation?.version===job.version ? preparation.script?.shots ?? [] : [];
    const cues=(job.kind==='trial' ? reviewShots.slice(0,1) : reviewShots).flatMap(shot=>{
      const cue=shot.actionCheck?.cue;
      return cue ? [{id:shot.id,time:shot.start+cue.at,visible:cue.visible}] : [];
    });
    return <section className="guided-video-stage" aria-label={job.kind==='trial'?'视频试片':'完整片段'} key={job.id} hidden={view!==(job.kind==='trial'?'trial':'final')}>
      <h3>{job.kind==='trial'?'查看试片':'完整片段'}</h3>
      <p role="status">{states[job.status]??job.status}</p>
      {waiting&&<div aria-label="视频制作进度">
        <progress aria-label={states[job.status]??'正在制作视频'} style={{width:'100%',maxWidth:420,height:8}}/>
        {elapsed!==null&&<p>已等待 {Math.floor(elapsed/60)} 分 {elapsed%60} 秒</p>}
      </div>}
      {job.status==='succeeded'&&<>
        {job.reviewStatus==='unavailable'&&job.errorCode&&<p role="status">{readableError(job.errorCode)}</p>}
        {asset?.filePath&&job.kind==='final'?<ProductionVoiceReview key={asset.id} taskId={task.id} original={asset} versions={state.assets??[]} plan={preparation?.version===job.version?preparation:null} onProceed={job.delivered&&onOpenTask?path=>onOpenTask(task.id,path):undefined}/>:asset?.filePath?<GuidedVideoPlayer taskId={task.id} assetId={asset.id} filePath={asset.filePath} label={job.kind==='trial'?'视频试片':'完整片段'}/>:<Button disabled={!!busy} onClick={()=>void act('正在接收并保存视频',()=>window.gravity.productionVideo.receive(task.id,job.id))}>接收并播放{job.kind==='trial'?'试片':'完整片段'}</Button>}
        {!job.approved&&job.artifact&&!['pending','running','not_required'].includes(job.reviewStatus)&&<Button variant="outline" disabled={disabled} onClick={()=>void act('正在重新核对',()=>window.gravity.productionVideo.review(task.id,job.id,job.artifact!.sha256))}>重新核对画面、声音和水印</Button>}
        {cues.length>0 && <details open={job.reviewStatus==='unavailable'}><summary>按时间核对关键动作</summary><ul>{cues.map(cue=><li key={cue.id}>{cue.time.toFixed(1)} 秒 · {cue.visible}</li>)}</ul></details>}
        <p>{reviews[job.reviewStatus]??'请播放核对效果'}</p>
        {job.review?.report.items.some(i=>i.verdict!=='close')&&<details><summary>查看效果核对记录</summary><ul>{job.review.report.items.filter(i=>i.verdict!=='close').map((i,n)=><li key={n}>{i.time.toFixed(1)} 秒：{i.evidence} {i.repair}</li>)}</ul></details>}
        {job.kind==='trial'&&!job.approved&&<>
          {actionBlocked&&<p role="alert">动作方向或过程尚未通过核对，请先修正试片，再继续完整制作。</p>}
          <label className="production-approval"><input type="checkbox" checked={accepted} disabled={editingTrial||actionBlocked||!asset||!job.delivered||dirty||disabled||['pending','running'].includes(job.reviewStatus)} onChange={e=>setAccepted(e.target.checked)}/>我已播放并核对机位、动作方向和声音，确认按这版制作完整片段</label>
          <Button disabled={editingTrial||actionBlocked||!accepted||dirty||disabled||!job.delivered} onClick={()=>void act('正在提交完整制作',()=>window.gravity.productionVideo.approve(task.id,job.id,job.version,true))}>确认试片并生成完整片段</Button>
          <p>{dirty?'要求已经修改，请先更新方案。':!asset||!job.delivered?'先接收并播放这版试片，核对后才能继续。':['pending','running'].includes(job.reviewStatus)?'正在自动核对效果，结束后可确认。':!accepted?'播放核对后，勾选上方确认项即可继续。':'继续将生成剩余镜头并消耗生成额度，已确认的试片会保留。'}</p>
          <Button variant="outline" disabled={disabled} aria-expanded={editingTrial} onClick={()=>{setEditingTrial(true);setAccepted(false);}}>效果不满意，修改要求</Button>
          {editingTrial&&<TrialRevisionEditor disabled={disabled||dirty} key={job.id+":"+job.artifact?.sha256} suggestions={trialRevisionSuggestions(preparation,job)} onCancel={()=>setEditingTrial(false)} onSubmit={revision=>void act('正在按修改要求更新分镜',async()=>{
            if(!preparation)return;
            const revisions=[...(preparation.brief.revisions??[]),revision];
            if(revisions.length>30)throw Error('修改记录已达上限，请在想法与参考中整理完整要求后继续。');
            const signature=JSON.stringify([preparation.id,preparation.version,revisions]);
            if(revisionRequest.current.signature!==signature)revisionRequest.current={signature,key:crypto.randomUUID()};
            const result=await window.gravity.productionVideo.prepare(task.id,{...(preparation.referenceId&&!preparation.inspirationOnly?{referenceId:preparation.referenceId}:{}),...(revision.startsWith('针对上一版试片修改：')?{revisionOf:preparation.id}:{}),requestKey:revisionRequest.current.key,brief:{...preparation.brief,revisions}});
            if(alive.current){setEditingTrial(false);setView(result.status==='failed'?'reference':'plan');}
          })}/>}
          {editingTrial&&dirty&&<p>你还有未用于分镜的修改，请先到“想法与参考”更新方案，再调整试片。</p>}
        </>}
      </>}
      {job.kind==='final'&&job.id===final?.id&&['succeeded','failed'].includes(job.status)&&preparation?.script&&<details>
        <summary>只重做一个镜头</summary>
        <p>选择需要修正的镜头，其余镜头直接复用。原片保留，完成后生成一个新版本并重新核对衔接。此操作会消耗一次生成额度。</p>
        <label>需要重做的镜头<select aria-label="需要重做的镜头" value={repairIndex} disabled={disabled||dirty} onChange={e=>setRepairIndex(Number(e.target.value))}>{preparation.script.shots.map((shot,i)=><option key={shot.id} value={i}>第 {i+1} 镜 · {shot.start}–{shot.end} 秒 · {shot.purpose}</option>)}</select></label>
        <label>这一镜需要怎样修正<Textarea aria-label="单镜修正要求" maxLength={1000} value={repairNote} disabled={disabled||dirty} onChange={e=>setRepairNote(e.target.value)} placeholder="例如：保持人物和机位，修正这一镜的行进方向。"/></label>
        <Button disabled={disabled||dirty||!repairNote.trim()} onClick={()=>void act('正在提交单镜重做',async()=>{
          const signature=JSON.stringify([job.id,job.version,repairIndex,repairNote.trim()]);
          if(repairRequest.current.signature!==signature)repairRequest.current={signature,key:crypto.randomUUID()};
          return window.gravity.productionVideo.repairShot(task.id,job.id,job.version,repairIndex,repairNote.trim(),'desktop-repair:'+repairRequest.current.key);
        })}>确认只重做第 {repairIndex+1} 镜并生成新版</Button>
        {dirty&&<p>制作要求已修改，请先更新方案，再进行单镜重做。</p>}
      </details>}
      {['failed','uncertain'].includes(job.status)&&<><p role="alert">{readableError(job.errorCode??'制作尚未完成，请核对已有任务。')}</p><p>{['WAN_PROVIDER_BALANCE','MEDIA_PROVIDER_BALANCE','MEDIA_PROVIDER_PAYMENT'].includes(job.errorCode??'')?'充值或更新配置后可重试。将使用当前配置提交此前被拒绝的镜头，已完成的结果会保留；成功提交可能产生费用。':'已完成的结果会保留；先核对已有任务，再继续未完成的制作。'}</p><Button variant="outline" disabled={!!busy} onClick={()=>void act('正在核对并继续已有任务',()=>window.gravity.productionVideo.resume(task.id,job.id))}>{['WAN_PROVIDER_BALANCE','MEDIA_PROVIDER_BALANCE','MEDIA_PROVIDER_PAYMENT'].includes(job.errorCode??'')?'使用当前配置重试':'核对并继续已有任务'}</Button></>}
    </section>;
  }
  return <div className="production-video-journey" data-production-task={task.id}>
    {finalReviewNote&&<aside><strong>成片修改意见</strong><p>{finalReviewNote}</p></aside>}
    <div className="production-next-step" ref={heading} tabIndex={-1}>
      <h3>{title}</h3><p>{dirty&&preparation&&!active&&!preparing?'当前编辑尚未用于分镜。可更新方案，也可恢复已保存的要求。':progress.detail}</p>
      {view!==nextStep&&<Button onClick={()=>show(nextStep)}>继续当前步骤</Button>}
      <nav aria-label="视频制作步骤"><ol>{steps.filter(step=>((preparation&&!preparation.scope)||state.jobs.length>0)||step.id==='reference'||step.id==='plan').map((step,i)=><li key={step.id}><button type="button" aria-current={view===step.id?'step':undefined} onClick={()=>show(step.id)}><span>{i+1}</span>{step.label}{nextStep===step.id&&<small>待继续</small>}</button></li>)}</ol></nav>
    </div>
    <section className="guided-video-stage" hidden={view!=='reference'}>
      <h3>想法与制作要求</h3>
      {task.topic?.trim()&&<p className="production-task-context">当前作品：<strong>{task.topic}</strong></p>}
      <fieldset disabled={disabled} className="production-creation-mode">
        <legend>剧本类型</legend>
        <div className="production-segments">
          <label><input type="radio" name={'script-type-'+task.id} checked={scriptType==='story'} onChange={()=>{setScriptType('story');changed();}}/><span>剧情型<small>Gravity 编剧与分镜</small></span></label>
          <label><input type="radio" name={'script-type-'+task.id} checked={scriptType==='demo'} onChange={()=>{setScriptType('demo');changed();}}/><span>功能演示型<small>Gravity 编剧与分镜</small></span></label>
        </div>
      </fieldset>
      <div className="production-format-settings">
        <fieldset className="production-setting" disabled={disabled}>
          <legend>成片总时长</legend>
          <div className="production-duration-options" role="group" aria-label="选择成片总时长">
            {[15,30,60].map(seconds=><button key={seconds} type="button" disabled={disabled} aria-pressed={!customDuration&&duration===seconds} onClick={()=>{setDuration(seconds);setCustomDuration(false);changed();}}>{seconds} 秒</button>)}
            <button type="button" disabled={disabled} aria-pressed={customDuration} onClick={()=>setCustomDuration(true)}>自定义</button>
          </div>
          {customDuration&&<label className="production-custom-duration"><span>自定时长</span><input aria-label="成片总时长（秒）" type="number" min={5} max={120} step={1} disabled={disabled} value={duration} onChange={e=>{setDuration(Number(e.target.value));changed();}}/><span>秒</span></label>}
          <p>可自定 5–120 秒。创意、剧本和分镜都会按这个总时长安排。</p>
        </fieldset>
        <fieldset className="production-setting" disabled={disabled}>
          <legend>画面比例</legend>
          <div className="production-ratio-options">
            {([{value:'9:16',title:'竖屏',detail:'适合手机全屏观看',shape:'portrait'},{value:'16:9',title:'横屏',detail:'适合横向画面展示',shape:'landscape'}] as const).map(option=><label key={option.value} className={ratio===option.value?'is-selected':''}>
              <input type="radio" name={'production-ratio-'+task.id} checked={ratio===option.value} disabled={disabled} onChange={()=>{setRatio(option.value);changed();}} aria-label={option.title+' '+option.value}/>
              <span className={'production-ratio-shape '+option.shape} aria-hidden="true"/>
              <span><strong>{option.title} <span>{option.value}</span></strong><small>{option.detail}</small></span>
            </label>)}
          </div>
        </fieldset>
      </div>
      <fieldset disabled={disabled} className="production-creation-mode">
        <legend>创作方式</legend>
        <div className="production-segments">
          <label><input type="radio" name={'production-mode-'+task.id} value="idea" checked={mode==='idea'} onChange={()=>{setMode('idea');setPendingIdea(null);changed();}}/><span>从想法开始</span></label>
          <label><input type="radio" name={'production-mode-'+task.id} value="reference" checked={mode==='reference'} onChange={()=>{setMode('reference');setPendingIdea(null);changed();}}/><span>参考视频创作</span></label>
        </div>
      </fieldset>
      {mode==='idea'?<p>没有参考视频也可以。先说说你想表达什么，再整理分镜供你核对。</p>:<>
      {references.length?<label>参考视频<select aria-label="制作参考视频" disabled={disabled} value={referenceId} onChange={e=>{setReferenceId(e.target.value);setRegion(undefined);changed();}}>{references.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></label>:<p>导入参考视频，再说明想借鉴哪些效果；没有视频可选择“从想法开始”。</p>}
      <Button variant="outline" disabled={disabled} onClick={()=>void act('正在导入参考',importReference)}>{references.length?'导入另一条参考':'导入参考视频'}</Button>
      {reference&&<ReferenceRegionPicker taskId={task.id} assetId={reference.id} region={region} disabled={disabled} onChange={r=>{setRegion(r);changed();}} onPosition={()=>{}}/>}
      </>}
      {mode==='idea'&&!isIndependentCreation(task)&&ideas.length>0&&<section className="production-ideas" aria-label="任务想法选项">
        <h4>选一个方向，再补充你的想法</h4>
        <p>根据这条任务提供，选择后仍可修改。</p>
        <div className="production-idea-options">{ideas.map(idea=><button key={idea.id} type="button" disabled={disabled} aria-pressed={ideaIntent.trim()===idea.intent} onClick={()=>useIdea(idea)}>
          <span className="production-choice-mark" aria-hidden="true"/>
          <span><strong>{idea.title}</strong><span className="production-idea-summary">{idea.summary.length>160?idea.summary.slice(0,160)+'…':idea.summary}</span></span>
        </button>)}</div>
        {pendingIdea&&<div className="production-idea-apply" role="region" aria-label="应用想法">
          <p>你已经填写了描述。如何使用“{pendingIdea.title}”？</p>
          <div><Button disabled={disabled} onClick={()=>applyIdea(true)}>追加到当前想法</Button><Button variant="outline" disabled={disabled} onClick={()=>applyIdea(false)}>替换当前想法</Button><Button variant="ghost" disabled={disabled} onClick={()=>setPendingIdea(null)}>取消</Button></div>
        </div>}
      </section>}
      <label htmlFor={'production-intent-'+task.id}>{mode==='idea'?'你想拍什么':'这次需要复刻的效果'}</label>
      <Textarea id={'production-intent-'+task.id} className="guided-video-feedback" placeholder={mode==='idea'?(isIndependentCreation(task)?'你打算拍什么？可以写故事、人物、画面或想传达的内容，之后随时调整。':videoIdeaPlaceholder(task)):'说明想保留或改变的动作、机位、节奏和声音。'} disabled={disabled} value={intent} onChange={e=>{setIntent(e.target.value);setPendingIdea(null);changed();}}/>
      <p>一句话也可以，完善后会直接填入上方，可继续编辑或撤销。</p>
      <Button variant="outline" disabled={disabled||!intent.trim()} onClick={async()=>{
        if(locked.current)return;locked.current=true;setExpanding(true);setExpandError('');
        try{const text=await window.gravity.productionVideo.expandIntent(task.id,intent,mode);if(alive.current){setExpanded({text,source:intent,mode});setIntent(text);changed();}}
        catch(e){if(alive.current)setExpandError(readableError(String((e as Error).message??e)));}
        finally{locked.current=false;if(alive.current)setExpanding(false);}
      }}>{expanding?'正在完善想法…':'帮我完善'}</Button>
      {expandError&&<p role="alert">{expandError} 原文已保留，可以重试。</p>}
      {expanded&&expanded.text===intent&&expanded.mode===mode&&<>
        <span role="status">已完善，可在上方继续修改。</span>
        <Button variant="ghost" disabled={disabled} onClick={()=>{setIntent(expanded.source);setExpanded(null);changed();}}>撤销完善</Button>
      </>}
      <label>视频风格<select aria-label="视频风格" value={style} disabled={disabled} onChange={e=>{setStyle(e.target.value as ProductionStyle);changed();}}>{productionStyles.map(value=><option key={value}>{value}</option>)}</select></label>
      <label>视频模型<select aria-label="视频模型" value={modelId} disabled={disabled} onChange={e=>{setResolution(undefined);setModelId(e.target.value as 'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video');changed();}}>
        <option value="MiniMax-H3-Lite">H3 Lite</option><option value="MiniMax-H3">H3</option>
        <option value="wan3.0-video">Wan 3.0</option>
      </select></label>
      <label>分辨率<select aria-label="分辨率" disabled={disabled} value={resolution} onChange={e=>{setResolution(e.target.value as VideoResolution);changed();}}>{resolutions.map(value=><option key={value}>{value}</option>)}</select></label>
      {preparation&&!preparation.scope&&modelId==='wan3.0-video'&&services?.wan.available===false&&<p role="status">生成服务暂不可用，请管理员检查配置。</p>}
      {preparation?.failure&&<p role="alert">{readableError(preparation.failure)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={disabled||(mode==='reference'&&!reference)||!intent.trim()||!Number.isInteger(duration)||duration<5||duration>120} onClick={()=>prepare('screenplay')}>只出剧本</Button>
        <Button disabled={disabled||(mode==='reference'&&!reference)||!intent.trim()||!Number.isInteger(duration)||duration<5||duration>120} onClick={()=>prepare()}>{preparation?'更新剧本与分镜':'生成剧本与分镜'}</Button>
      </div>
      <p className="guided-video-note">只出剧本会在创意和剧本完成后停止。制作视频会继续生成美术参考图、分镜和试片，使用所选服务的额度。成片交给你终审。</p>
      {dirty&&preparation&&<><p>本页修改已在本机保存，重新整理方案后才会用于生成。旧方案仍保留。人物与剧本独立保存，可在对应编辑区撤销未保存修改。</p><Button variant="ghost" disabled={disabled} onClick={restore}>恢复上次视频参数与想法</Button></>}
    </section>
    {window.gravity.productionStudio&&(view==='reference'||view==='plan')&&<ProductionDirectingEditor key={task.profileId+':'+task.id} taskId={task.id} scriptType={scriptType} profileId={task.profileId??''} intent={intent} mode={mode} ratio={ratio} script={preparation?.script} disabled={!!busy||active||preparing||expanding} onDirty={setDirectingEdited} onSaved={value=>{setDirecting(value);changed();}}/>}
    {view==='plan'&&!preparation&&<section><p>还没有分镜，先描述想法，也可以添加参考视频。</p><Button onClick={()=>show('reference')}>去填写想法与参考</Button></section>}
    {preparation&&<section className="guided-video-stage" aria-label="制作方案" hidden={view!=='plan'}>
      <h3>{preparation.scope==='screenplay'?'剧本':'制作方案与分镜'}</h3>
      {preparation.sourceNotes&&<details><summary>制作简报与参考来源</summary><p className="whitespace-pre-wrap">{preparation.sourceNotes}</p></details>}
      {preparation.development&&(['concept','screenplay','artDirection'] as const).map(key=>preparation.development?.[key]&&<details key={key} open={key==='screenplay'&&preparation.scope==='screenplay'}><summary>{{concept:'创意提案',screenplay:'剧本',artDirection:'美术设计'}[key]}</summary><p className="whitespace-pre-wrap">{preparation.development[key]}</p>{key==='screenplay'&&preparation.development.selectionReason&&<p>选稿理由：{preparation.development.selectionReason}</p>}</details>)}
      {preparation.status==='ready'&&preparation.development?.screenplay&&<details>
        <summary>局部修改剧本</summary>
        <label>剧本修改意见<Textarea value={screenplayNote} maxLength={1200} onChange={e=>setScreenplayNote(e.target.value)} placeholder="例如，只调整结尾的动作，保留前面的对白"/></label>
        <Button disabled={disabled||dirty||!screenplayNote.trim()} onClick={()=>void act('正在修改本版剧本',async()=>{
          const revisions=[...(preparation.brief.revisions??[]),'针对本版剧本修改：'+screenplayNote.trim()];
          if(revisions.length>30)throw Error('修改记录已达上限');
          const result=await window.gravity.productionVideo.prepare(task.id,{scope:'screenplay',revisionOf:preparation.id,
            referenceId:preparation.referenceId,requestKey:crypto.randomUUID(),brief:{...preparation.brief,revisions}});
          if(result.status!=='failed'){
            requestKey.current=crypto.randomUUID();
            setScreenplayNote('');
          }
        })}>按意见修稿</Button>
      </details>}
      {preparation.scope==='screenplay'&&preparation.status==='ready'&&<Button variant="outline" disabled={disabled||dirty} onClick={()=>prepare()}>沿用剧本生成分镜</Button>}
      {preparation.status!=='ready'&&<p role="status">{preparation.status==='script'?(preparation.stage==='concept'?'正在提出创意':preparation.stage==='screenplay'?'正在编写剧本':preparation.stage==='artDirection'?'正在设计人物、场景和道具':preparation.stage==='artImage'?'正在制作美术参考图':preparation.stage==='checking'?'正在核对分镜':preparation.stage==='repairing'?'正在修订分镜':'正在编写分镜'):states[preparation.status]??preparation.status}{preparing&&preparation.startedAt?` · 累计 ${Math.max(0,Math.floor((now-preparation.startedAt)/1000))} 秒${preparation.updatedAt?` · 当前步骤 ${Math.max(0,Math.floor((now-preparation.updatedAt)/1000))} 秒`:""}`:''}</p>}
      {preparation.status==='failed'&&preparation.scope==='screenplay'&&preparation.revisionOf&&!dirty&&<Button disabled={disabled} onClick={()=>void act('正在重试本次修稿',()=>window.gravity.productionVideo.prepare(task.id,{
        scope:'screenplay',revisionOf:preparation.revisionOf,referenceId:preparation.referenceId,
        brief:preparation.brief,requestKey:crypto.randomUUID(),
      }))}>重试本次修稿</Button>}
      {preparation.status==='failed'&&preparation.canResume&&!dirty&&<><p>草稿已保存，将复用已有资料继续核对，不启动视频生成。</p><Button disabled={disabled} onClick={()=>prepare()}>继续核对</Button></>}

      {preparation.failure&&<p role="alert">{preparation.failure}</p>}
      {preparation.reference&&<details><summary>查看参考中实际观察到的动作</summary>{preparation.reference.segments.map(s=><p key={s.id}>{s.start.toFixed(1)}–{s.end.toFixed(1)} 秒：{s.picture} {s.action}{s.uncertainty&&'（尚不确定：'+s.uncertainty+'）'}</p>)}</details>}
      {preparation.script&&<><details><summary>查看方案理解</summary><p>{preparation.script.understanding}</p></details><ol className="production-shots">{preparation.script.shots.map((shot,i)=><li key={shot.id}><strong>{shot.start}–{shot.end} 秒{!i?' · 首镜':''}</strong><p>{shot.purpose}</p><p>{shot.initialState}</p><p>{shot.action}</p>
        {!hasNoSpeech&&storyboardLines.filter(line=>line.shot===i).map((line,index)=>
          <p key={index}><strong>{hasConfirmedLines?'生成用':'待确认'}{line.kind==='voiceover'?'旁白':'对白'} · {line.speaker}{line.listener&&' → '+line.listener}</strong>「{line.text}」{line.delivery&&<small> {line.delivery}</small>}</p>
        )}
        <p>结束：{shot.endState}</p>{shot.transition?.explanation&&<p>切入依据：{shot.transition.explanation}</p>}{shot.actionCheck&&<div><p><strong>动作验收：</strong>{shot.actionCheck.direction}</p><p>{shot.actionCheck.start} → {shot.actionCheck.end}</p>{shot.actionCheck.forbidden.length>0&&<p>不能出现：{shot.actionCheck.forbidden.join("；")}</p>}</div>}<details><summary>机位和声音</summary><p>{shot.framing} {shot.movement}</p><p>{shot.sound.ambience} {shot.sound.music}</p></details></li>)}</ol></>}
      {preparation.status==='ready'&&preparation.script&&preparation.brief.audio!=='silent'&&!trial&&<ProductionSpeechEditor taskId={task.id} key={preparation.id} preparation={preparation} disabled={disabled||dirty} onDirty={()=>setSpeechEdited(true)} onConfirm={confirmedSpeech=>void act('正在确认台词并核对分镜',async()=>{
        const revision=confirmedSpeech.length?'本次只使用逐镜确认的台词原文，不再改写；未安排台词的镜头无对白、无旁白。':'本次明确取消全片对白和旁白，保留其他已确认画面与声音要求。';
        const revisions=[...(preparation.brief.revisions??[]),revision];
        if(revisions.length>30)throw Error('修改记录已达上限，请先整理完整要求。');
        const brief={...preparation.brief,revisions,speechPolicy:'confirmed' as const,confirmedSpeech};
        const signature=JSON.stringify([preparation.id,brief]);
        if(speechRequest.current.signature!==signature)speechRequest.current={signature,key:crypto.randomUUID()};
        const result=await window.gravity.productionVideo.prepare(task.id,{...(preparation.referenceId&&!preparation.inspirationOnly?{referenceId:preparation.referenceId}:{}),scope:preparation.scope,requestKey:speechRequest.current.key,brief});
        if(result.status==='failed')speechRequest.current={signature:'',key:crypto.randomUUID()};
        if(alive.current)setView(result.status==='failed'?'reference':'plan');
      })}/>}
      {preparation.scope==='storyboard'&&preparation.status==='ready'&&<Button disabled={disabled||dirty||speechEdited} onClick={()=>void act('正在交给画布自动生成',()=>window.gravity.productionVideo.handoff(task.id,preparation.id,preparation.version!,'canvas'))}>确认剧本与分镜，交给画布自动生成</Button>}
      {speechPending&&preparation.status==='ready'&&!trial&&<p>请先确认台词修改，再生成试片。</p>}
      {preparation.status==='ready'&&!preparation.scope&&!trial&&<div className="production-step-action">
        {dirty?<><p>要求已经修改，这份分镜还没有更新。先更新方案，再生成试片。</p><Button onClick={()=>show('reference')}>返回并更新方案</Button></>:<><p>本次只生成首镜 {preparation.script?.shots[0]&&(preparation.script.shots[0].end-preparation.script.shots[0].start)} 秒试片，会消耗生成额度。确认效果后才继续完整片段。</p><Button disabled={disabled||!available||speechPending} onClick={()=>void act('正在提交试片',()=>window.gravity.productionVideo.start(task.id,preparation.id,preparation.version!))}>按这版分镜生成试片</Button></>}
        {!available&&<><p>生成服务暂不可用。方案已保存，请管理员检查服务后再重新检测。</p><Button variant="outline" disabled={!!busy} onClick={()=>void act('正在重新检测服务',refresh)}>重新检测生成服务</Button></>}
      </div>}
    </section>}
    {view==='trial'&&!trial&&<section><p>还没有当前方案的试片，先核对分镜再开始。</p><Button onClick={()=>show(preparation?'plan':'reference')}>{preparation?'去核对分镜':'去填写想法与参考'}</Button></section>}
    {view==='final'&&!final&&<section><p>先完成试片并确认效果，再生成完整片段。</p><Button onClick={()=>show(trial?'trial':preparation?'plan':'reference')}>{trial?'去播放并确认试片':preparation?'去核对分镜':'去填写想法与参考'}</Button></section>}
    {trial&&output(trial)}{final&&output(final)}
    {view==='final'&&state.jobs.some(j=>j.kind==='final'&&j.id!==final?.id&&j.status==='succeeded')&&<details><summary>查看之前的成片版本</summary>{state.jobs.filter(j=>j.kind==='final'&&j.id!==final?.id&&j.status==='succeeded').map(output)}</details>}
    {state.jobs.filter(j=>j.version!==preparation?.version&&['queued','submitting','running','collecting','uncertain'].includes(j.status)).map(output)}
    {busy&&<p role="status">{busy}。可以等待结果；关闭后重新打开此任务可查看已保存的进度。</p>}
    {error&&<div role="alert"><p>{readableError(error)}</p><Button variant="outline" disabled={!!busy} onClick={()=>void act('正在重新读取进度',refresh)}>重新读取进度</Button></div>}
    <details className="production-service-details"><summary>制作遇到问题？</summary><p>进度长时间没有更新时，可以重新读取。已有方案和视频会保留。</p><Button variant="outline" disabled={!!busy} onClick={()=>void act('正在刷新状态',refresh)}>刷新制作状态</Button></details>
  </div>;
}
