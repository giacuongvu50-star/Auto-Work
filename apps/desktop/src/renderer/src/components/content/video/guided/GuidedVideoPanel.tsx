import {isIndependentCreation} from '@gravity/core';
import {useWanAvailability,WanAvailabilityNotice} from '../studio/useWanAvailability';
import ProductionVideoJourney from '../production/ProductionVideoJourney';
import type { ProductionWorkspace } from '@gravity/core';
import {sameReferenceRegion} from '@gravity/core';
import { taskVideoReferences } from '../reference/taskVideoReferences';
import { referenceError } from '@/lib/referenceError';
import { EffectJudgment } from '../studio/VideoEffectControls';
import { CREATIVE_CAMERA_LABELS, VIDEO_EFFECT_ASPECTS, guidedFeedbackApplied, type GuidedSpeechInput, type VideoEffectSelection } from '@gravity/core';
import GuidedVideoPlayer from './GuidedVideoPlayer';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Asset, ContentVariant, CreativeGuidance, CreativeWorkSet, PlanTask } from '@gravity/core';
import type { GuidedVideoPlan, GuidedVideoJudgment, GuidedVideoReview } from '../../../../../../main/media/video/guidedVideo';
import type { MediaJob } from '../../../../../../main/media/usage/mediaQueue';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { fileUrl } from '@/lib/fileUrl';
import WorkshopTaskSelect from '../../workspace/tasks/WorkshopTaskSelect';
import CreativeConversationPanel from '../../workspace/conversation/CreativeConversationPanel';
import OpenInPlayer from '../../generation/OpenInPlayer';
import { useWorkshopMemory } from '../../workspace/tasks/useWorkshopMemory';
import './guided-video.css';
import { useVideoWorkspace } from '../studio/useVideoWorkspace';
import { VideoReferenceSetup } from '../reference/VideoReferenceSetup';
import VideoFeedbackSuggestions from '../studio/VideoFeedbackSuggestions';
import VideoQuotaSummary from '../studio/VideoQuotaSummary';
import GuidedSpeechEditor from './GuidedSpeechEditor';
import VideoReferenceInsights, { referenceTime } from '../reference/VideoReferenceInsights';
import type { GuidedReferenceRecord } from '../../../../../../main/research/references/guidedReference';
import { Clapperboard, Move, Music2, PencilLine } from 'lucide-react';

type Step = 'direction' | 'reference' | 'preference' | 'plan' | 'trial' | 'final';
function fitFeedback(field:HTMLTextAreaElement|null) {
  if(!field)return;
  field.style.height='auto';
  field.style.height=`${Math.max(168,Math.min(360,field.scrollHeight))}px`;
}
export default function GuidedVideoPanel({ tasks, onGenerated, onOpenTask, onMaterials, sourceVariant }: {
  sourceVariant?:ContentVariant;tasks: PlanTask[]; onGenerated?: () => void; onOpenTask?: (id: string, videoPath?:string) => void; onMaterials: () => void;
}) {
  const [picked,setPicked] = useWorkshopMemory('task:video');
  const available = tasks.filter(t => t.format === 'video_script');
  const task = available.find(t => t.id === picked) ?? available[0];
  return <section className="guided-video" aria-label="一步步制作视频">
    <header><h2>把你想要的画面，一起做出来</h2><p>从你的想法和参考开始，制作过程中可以继续调整。</p></header>
    {available.length>1&&<WorkshopTaskSelect tasks={available} value={task?.id ?? ''} onChange={setPicked} label="这次制作的任务"/>}
    {task ? <VideoJourney key={task.id+(isIndependentCreation(task)?'':task.topic)+task.channel} task={task} sourceVariant={sourceVariant} onGenerated={onGenerated} onOpenTask={onOpenTask} onPreparedMaterials={onMaterials}/> : <p>先创建一个视频任务，我们会沿用任务中的想法继续聊。</p>}
    <section className="guided-video-tools"><p>没有参考视频？也可以根据自己的截图、录屏或照片直接准备方案。</p><Button variant="outline" onClick={onMaterials}>用自己的素材制作</Button></section>
  </section>;
}

type JourneyProps={ sourceVariant?:ContentVariant;task: PlanTask; onGenerated?: () => void; onOpenTask?: (id: string, videoPath?:string) => void; onPreparedMaterials?:()=>void };
export function VideoJourney(props:JourneyProps) {
  const [workspace,setWorkspace]=useState<ProductionWorkspace|null>(null),[error,setError]=useState('');
  const [checking,setChecking]=useState(!!window.gravity.productionVideo),[attempt,setAttempt]=useState(0);
  useEffect(()=>{if(!window.gravity.productionVideo)return;let live=true;setChecking(true);setError('');
    void window.gravity.productionVideo.state(props.task.id).then(state=>{if(live)setWorkspace(state);}).catch(e=>{if(live)setError(String(e.message??e));}).finally(()=>{if(live)setChecking(false);});return()=>{live=false;};
  },[props.task.id,attempt]);
  if(checking)return <p role="status">正在读取制作流程与云端任务…</p>;
  if(error)return <div><p role="alert">{error}</p><Button variant="outline" onClick={()=>setAttempt(n=>n+1)}>重新连接制作流程</Button></div>;
  if(workspace&&(workspace.enabled||!!workspace.routing||['xiangong-h3','h3-auto'].includes(workspace.preparation?.executor??'')))return <ProductionVideoJourney key={props.task.id} task={props.task} initial={workspace} sourceVariant={props.sourceVariant} onGenerated={props.onGenerated} onOpenTask={props.onOpenTask}/>;
  return <LegacyVideoJourney {...props}/>;
}
function LegacyVideoJourney({ task, onGenerated, onOpenTask, onPreparedMaterials }:JourneyProps) {
  const wanService=useWanAvailability();
  const [videoModel,setVideoModel]=useState<'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video'>('MiniMax-H3-Lite');
  const [step,setStep] = useState<Step>('direction'), [loaded,setLoaded] = useState(false);
  const [guidance,setGuidance] = useState<CreativeGuidance>(), [plan,setPlan] = useState<GuidedVideoPlan>();
  const [intent,setIntent] = useState(''), [changingReference,setChangingReference] = useState(false);
  const [references,setReferences] = useState<Asset[]>([]), [referenceId,setReferenceId] = useState('');
  const [productionTrials,setProductionTrials]=useState<NonNullable<Awaited<ReturnType<typeof window.gravity.guidedVideo.state>>['productionTrials']>>([]);
  const [referenceAnalyses,setReferenceAnalyses]=useState<GuidedReferenceRecord[]>([]),[inspecting,setInspecting]=useState(false);
  const [recommendations,setRecommendations] = useState<CreativeWorkSet>(), [candidate,setCandidate] = useState(0);
  const [source,setSource] = useState<'file'|'url'|'recommend'>('file'), [url,setUrl] = useState('');
  const [inputs,setInputs] = useState<Partial<Record<Step,string>>>({}), [preference,setPreference] = useState(''), [shot,setShot] = useState(0);
  const input = inputs[step] ?? '';
  const feedbackField=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>fitFeedback(feedbackField.current),[input,step]);
  useEffect(()=>{const resize=()=>fitFeedback(feedbackField.current);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);
  const setInput = (value:string) => setInputs(previous => ({...previous,[step]:value}));
  const [job,setJob] = useState<MediaJob>(), [stale,setStale] = useState(false), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const [script,setScript] = useState<ContentVariant>();
  const [speechInputs,setSpeechInputs]=useState<Record<number,GuidedSpeechInput>>({});
  const [feedbackReceipt,setFeedbackReceipt]=useState('');
  const [selection,setSelection] = useState<VideoEffectSelection>();
  const [judgments,setJudgments] = useState<GuidedVideoJudgment[]>([]), [review,setReview] = useState<GuidedVideoReview>();
  const [embedded,setEmbedded] = useState<{id:string;url:string}>();
  const [webPreviewId,setWebPreviewId]=useState('');
  const [progress,setProgress] = useState(''), [retryPlan,setRetryPlan] = useState(false);
  const [startAfterPlan,setStartAfterPlan]=useState(false);
  const [finished,setFinished] = useState('');
  const alive = useRef(true), lock = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const reference = references.find(a => a.id === referenceId), advice = recommendations?.items[candidate];
  const active = !!job && (['queued','running'].includes(job.state) || job.pages.some(p => p.state === 'running'));
  const disabled = busy || active;
  const accepted = VIDEO_EFFECT_ASPECTS.every(k=>judgments.find(j=>j.aspect===k)?.verdict==='close');
  const sample = job?.pages.find(p => p.index === job.sampleIndex);
  const sampleReady = sample?.state === 'succeeded' && sample.result?.ok && !sample.result.placeholder;
  const failedPage=job?.pages.find(p=>p.state==='failed'||p.state==='interrupted');
  const rawFailure=failedPage?.result?.error ? referenceError(failedPage.result.error) : '';
  const failureReason=rawFailure.includes('本任务生成次数上限')?'上次被旧版启动次数限制拦下；该限制已取消，可以重试未完成的试片。':rawFailure;
  const complete = job?.state === 'succeeded' && job.pages.every(p => p.state === 'succeeded' && p.result?.ok && !p.result.placeholder);
  const appliedFeedback=guidedFeedbackApplied(input,plan?.latestFeedback);
  const pendingFeedback = [inputs.plan,inputs.trial].some(value=>!!value?.trim()&&!guidedFeedbackApplied(value,plan?.latestFeedback));
  const selectedShot = plan?.outline.shots[shot];
  const hasSpeech = plan?.speechConfirmed?.some(index=>!!plan.outline.shots[index]?.speech?.text);
  const contextChanged=!!plan&&(referenceId!==plan.referenceId||JSON.stringify(selection)!==JSON.stringify(plan.selection)||(inputs.preference??plan.preference)!==plan.preference);
  const sameReference=(r:{referenceId:string;selection?:VideoEffectSelection})=>r.referenceId===referenceId&&!!selection&&r.selection?.start===selection.start&&r.selection?.end===selection.end&&sameReferenceRegion(r.selection?.region,selection.region);
  const referenceBrief=referenceAnalyses.find(sameReference)?.brief??(plan&&sameReference(plan)?plan.referenceBrief:undefined);
  const memory = useVideoWorkspace(task.id, loaded && !!guidance, {
    referenceId, selection, preference:inputs.preference ?? preference ?? intent,
    planFeedback:inputs.plan ?? '', trialFeedback:inputs.trial ?? '', planId:plan?.id,
    speechInputs,
  });
  async function load(restore = false) {
    const state = await window.gravity.creative.state(task.id,'video');
    const next = state.guidance ? await window.gravity.guidedVideo.state(task.id) : undefined;
    if (!alive.current) return;
    if(restore&&!next?.plan&&state.drafts?.length&&onPreparedMaterials){onPreparedMaterials();return;}
    const adopted = (state.drafts ?? []).map(d => d.referenceId).filter((id): id is string => !!id);
    const inherited = taskVideoReferences(state.references, task, adopted, next?.plan?.referenceId);
    setGuidance(state.guidance); setReferences(inherited); setIntent(state.intent ?? '');
    setReferenceAnalyses(next?.referenceAnalyses??[]); setProductionTrials(next?.productionTrials??[]);
    if(!restore)setInputs(previous=>({...previous,preference:previous.preference??next?.plan?.preference??state.intent??state.guidance?.preferences??''}));
    if (restore) {
      const saved=next?.workspace?.planId===next?.plan?.id?next?.workspace:undefined;
      const refId=saved?.referenceId && inherited.some(r=>r.id===saved.referenceId) ? saved.referenceId : next?.plan?.referenceId ?? (inherited.length === 1 ? inherited[0].id : '');
      setInputs({preference:saved?.preference ?? next?.plan?.preference ?? state.intent ?? state.guidance?.preferences ?? '',plan:saved?.planId===next?.plan?.id?saved?.planFeedback ?? '':'',trial:saved?.planId===next?.plan?.id?saved?.trialFeedback ?? '':''});
      setReferenceId(refId);setSelection(saved?.referenceId===refId?saved?.selection:next?.plan?.referenceId===refId?next?.plan?.selection:undefined);
      setScript(next?.script);
      setSpeechInputs(saved?.speechInputs??{});
      if(next?.plan)setInputs(previous=>({...previous,plan:guidedFeedbackApplied(previous.plan,next.plan?.latestFeedback)?'':previous.plan,trial:guidedFeedbackApplied(previous.trial,next.plan?.latestFeedback)?'':previous.trial}));
    }

    if (next) {
      setPlan(next.plan); setJudgments(next.judgments ?? []); setReview(next.review); setStale(next.stale); setFinished(next.finished ?? ''); const current = next.jobs.at(-1); setJob(current); if(restore&&current)setVideoModel(current.pages[0]?.input?.modelId==='wan3.0-video'?'wan3.0-video':current.pages[0]?.input?.modelId==='MiniMax-H3'?'MiniMax-H3':'MiniMax-H3-Lite');
      if (restore && next.productionTrials?.length) { setStep('trial'); if(next.plan)setPreference(next.plan.preference); }
      else if (restore && next.plan) { setPreference(next.plan.preference); setStep(next.stale ? 'preference' : current ? 'trial' : 'plan'); }
      else if (restore) setStep(inherited.length === 1 || next.workspace?.referenceId && inherited.some(r=>r.id===next.workspace?.referenceId) ? 'preference' : 'reference');
    }
    if (restore) setLoaded(true);
    return inherited;
  }
  useEffect(() => { alive.current = true; void load(true).catch(e => { if (alive.current) { setError(referenceError(e)); setLoaded(true); } }); return () => { alive.current = false; }; },[]);
  useEffect(() => {
    if (!guidance) return;
    const refresh = () => void window.gravity.guidedVideo.state(task.id).then(next => { if(alive.current)setProgress(next.progress ?? ''); if (alive.current && !lock.current) { setProductionTrials(next.productionTrials??[]); setJudgments(next.judgments ?? []); setReview(next.review); setProgress(next.progress ?? ''); setJob(next.jobs.filter(j=>(j.pages[0]?.input?.modelId??'MiniMax-H3-Lite')===videoModel).at(-1)); setStale(next.stale); setFinished(next.finished ?? ''); } }).catch(e => { if (alive.current) setError(referenceError(e)); });
    const timer = setInterval(refresh,2500); return () => clearInterval(timer);
  },[guidance,task.id,videoModel]);
  useEffect(() => { heading.current?.focus(); },[step,referenceId,plan?.id,sample?.result?.filePath]);
  async function run(action: () => Promise<void>) {
    if (lock.current || active) return;
    lock.current = true; setBusy(true); setError(''); setProgress(''); setRetryPlan(false); setStartAfterPlan(false);
    try { await action(); } catch(e) { if (alive.current) setError(referenceError(e)); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function chooseImported(id: string | null) {
    if (!id || !alive.current) return;
    await load(); if (alive.current) { setReferenceId(id); setSelection(undefined); setRecommendations(undefined); setChangingReference(false); setStep('preference'); }
  }
  async function prepare(feedback?: string) {
    setFeedbackReceipt('');
    setRetryPlan(true);
    setProgress('正在保存这次修改意见…');
    if(!await memory.save())throw Error('修改意见暂未保存，请重试。输入仍保留在当前页面。');
    setProgress('正在按你的意见调整脚本与分镜…');
    const next = await window.gravity.guidedVideo.plan(task.id,referenceId,feedback ? preference : input.trim() || '请根据当前任务，推荐最值得借鉴的一处，并说清楚画面会怎么变化',feedback ? plan?.id : undefined,feedback,selection);
    if (alive.current) {
      const changed=next.outline.shots.flatMap((s,index)=>JSON.stringify(s)!==JSON.stringify(plan?.outline.shots[index])?[index]:[]);
      setFeedbackReceipt(feedback ? next.id===plan?.id?'这条意见已经应用，不用再提交。':changed.length?`已更新第 ${changed.map(i=>i+1).join('、')} 镜，可查看分镜后开始试片。`:'本次没有改变镜头内容，可查看当前分镜并开始试片。' : '');
      setRetryPlan(false); setPlan(next); setSelection(next.selection);
      if(next.id!==plan?.id){setJudgments([]);setReview(undefined);setJob(undefined);setFinished('');setSpeechInputs({});}
      setPreference(next.preference); setStale(false); setInputs(previous=>({...previous,preference:next.preference,plan:'',trial:''}));
      setShot(feedback?Math.min(changed.length&&!changed.includes(shot)?changed[0]:shot,next.outline.shots.length-1):0); setStep('plan');
    }
    return next;
  }
  async function adjustAndTrial(feedback:string){
    setStartAfterPlan(true);
    const next=await prepare(feedback);
    if(!alive.current)return;
    const waiting=next.outline.shots.findIndex(s=>s.speechRequested);
    if(waiting!==-1){setShot(waiting);setFeedbackReceipt('分镜已更新；这镜需要先聊台词，再决定是否做试片。');return;}
    setProgress('分镜已更新，正在开始6秒试片…');
    const nextJob=await window.gravity.guidedVideo.start(task.id,next.id,videoModel);
    if(alive.current){setJob(nextJob);setStep('trial');}
  }
  async function draftSpeech(value:GuidedSpeechInput){
    await run(async()=>{
      if(!await memory.save())throw Error('台词想法暂未保存，请重试；输入仍保留。');
      const next=await window.gravity.guidedVideo.draftSpeech(task.id,plan!.id,shot,value);
      if(alive.current){setPlan(next);setSpeechInputs(old=>({...old,[shot]:{...value,text:''}}));}
    });
  }
  async function confirmSpeech(draftId:string|null,text:string|null){
    await run(async()=>{
      const next=await window.gravity.guidedVideo.confirmSpeech(task.id,plan!.id,shot,draftId,text);
      if(alive.current){setPlan(next);const state=next.speechStates?.[shot];if(state)setSpeechInputs(old=>({...old,[shot]:{...state.brief,text:state.text}}));}
    });
  }
  const back = (target: Step) => {
    setError(''); setRetryPlan(false);
    if(target==='preference')setInputs(previous => ({...previous,preference:previous.preference ?? preference}));
    setStep(target);
  };
  const referenceStep:Step = !guidance ? 'direction' : reference?.filePath ? 'preference' : 'reference';
  async function compose() {
    await run(async()=>{
      const result=await window.gravity.video.composeStory(job!.id);
      if(!result.ok||!result.filePath)throw Error(result.error||'拼接未完成');
      if(alive.current){setFinished(result.filePath);onGenerated?.();}
    });
  }
  return <div className="guided-video-journey" aria-busy={busy}>
    <nav aria-label="视频创作进度">{([
      [referenceStep,'参考与想法',['direction','reference','preference'].includes(step)],
      ['plan','确认脚本与分镜',step==='plan'],['trial','看试片',step==='trial'],['final','完整制作',step==='final'],
    ] as const).map(([target,label,current])=><button key={label} type="button" disabled={!loaded} aria-current={current?'step':undefined} onClick={()=>back(target)}>{label}</button>)}</nav>
    {!loaded ? <p role="status">正在找回这次的创作…</p> : <>
      {active && !['trial','final'].includes(step) && <p role="status">视频正在后台制作，可切换步骤查看；当前镜头完成后可修改方案。<Button variant="link" onClick={()=>back(job?.sampleApproved?'final':'trial')}>查看制作进度</Button></p>}
      {step !== 'direction' && guidance && <details className="guided-video-context"><summary>查看参考与要求{reference ? ` · ${reference.title}` : ''}</summary>
        {reference && <p><strong>已选参考：</strong>{reference.title}</p>}
        <p><strong>创作目标：</strong>{guidance.goal}</p>
        {(intent || guidance.preferences) && <p><strong>你的想法：</strong>{intent || guidance.preferences}</p>}
        {script && <details><summary>查看任务原脚本</summary><p className="guided-video-script">{script.body}</p></details>}
        <div className="guided-video-actions"><Button variant="ghost" disabled={disabled} onClick={() => { setChangingReference(true); back('reference'); }}>更换参考</Button><Button variant="ghost" disabled={disabled} onClick={() => back('direction')}>调整方向</Button>{plan&&<Button variant="ghost" disabled={disabled} onClick={()=>back('preference')}>编辑想法与片段</Button>}</div>
      </details>}
      {step === 'direction' && <CreativeConversationPanel taskId={task.id} kind="video" disabled={disabled} continueOnChoice onConfirmed={async () => { const inherited = await load(); if (alive.current) { if (inherited?.length === 1) { setReferenceId(inherited[0].id); setStep('preference'); } else setStep('reference'); } }}/ >}
      {step === 'reference' && <section>
        <h3 ref={heading} tabIndex={-1}>{references.length ? '这条任务已有参考，继续使用哪一条？' : '有没有一条视频，让你觉得“就想要这种感觉”？'}</h3>
        {references.length > 0 && <><div className="guided-video-actions">{references.map(r => <Button key={r.id} variant="outline" disabled={disabled} onClick={() => { setReferenceId(r.id); setSelection(undefined); setChangingReference(false); setStep('preference'); }}>{r.title}</Button>)}</div><Button variant="ghost" disabled={disabled} aria-expanded={changingReference} onClick={() => setChangingReference(!changingReference)}>{changingReference ? '收起添加入口' : '添加其他参考'}</Button></>}
        {(changingReference || !references.length) && <>
        <div className="guided-video-actions">{([['file','我有视频文件'],['url','我有视频链接'],['recommend','帮我找参考']] as const).map(([id,label]) => <Button key={id} variant={source===id?'default':'outline'} disabled={disabled} onClick={() => setSource(id)}>{label}</Button>)}</div>
        {source === 'file' && <Button variant="outline" disabled={disabled} onClick={() => void run(async () => chooseImported(await window.gravity.creative.import(task.id,'video','')))}>选择参考视频文件</Button>}
        {source === 'url' && <form onSubmit={e => { e.preventDefault(); void run(async () => chooseImported(await window.gravity.creative.fetchReference(task.id,'video',url.trim(),'用户提供的参考视频'))); }}><label htmlFor="guided-reference-url">粘贴原作品链接</label><Textarea id="guided-reference-url" rows={2} value={url} onChange={e => setUrl(e.target.value)} disabled={disabled} maxLength={2000}/><Button disabled={disabled||!url.trim()}>读取并预览视频</Button><p>无法读取时，可切换到“我有视频文件”导入；不会用标题假装读过视频。</p></form>}
        {source === 'recommend' && <><Button disabled={disabled} onClick={() => void run(async () => { const next = await window.gravity.creative.recommendWorks(task.id,'video'); if (alive.current) { setEmbedded(undefined); setRecommendations(next); setCandidate(0); setReferenceId(''); } })}>{recommendations?'再找一组参考':'根据这个任务找参考'}</Button><p>直接搜索当前平台的作品，在 Gravity 参考窗口查看。平台要求登录或验证时，会在应用内提示。</p>{recommendations?.notices.map((n,i) => <p key={i}>{n}</p>)}{recommendations && !advice && <p>本次未完成参考推荐，请查看上方的具体原因。可稍后重试，或导入自己的视频。</p>}
          {advice && <div className="guided-video-candidate">{advice.work.coverPath && <img src={fileUrl(advice.work.coverPath)} alt={advice.work.title+' · 视频封面'} style={{maxWidth:'100%',maxHeight:240,objectFit:'contain'}}/>}<h4>{advice.work.title}</h4><p>{advice.work.author}{advice.work.durationMs ? ` · ${Math.round(advice.work.durationMs/1000)} 秒` : ''}</p><p>{advice.fit}</p><p>{advice.work.observation ? `${Object.entries(advice.work.observation.metrics).map(([k,v])=>`${k} ${v}`).join(' · ')} · 采集于 ${new Date(advice.work.observation.capturedAt).toLocaleString('zh-CN')}` : '热度未验证 · 不代表爆款'}</p>
            <Button disabled={disabled} onClick={() => void run(async () => { const work = await window.gravity.creative.previewWork(task.id,'video',recommendations!.id,advice.work.id); if (work.referenceId) await chooseImported(work.referenceId); else if(work.webPreviewOpened) setWebPreviewId(work.id); else if(work.embedUrl && /^https:\/\/open\.douyin\.com\/player\/video\?vid=\d{10,25}&autoplay=0$/.test(work.embedUrl)) setEmbedded({id:work.id,url:work.embedUrl}); else throw Error('未读取到可用播放器，请换一条参考'); })}>在这里看这条视频</Button>
            {webPreviewId===advice.work.id&&<p role="status">已在 Gravity 参考窗口打开作品。需要逐帧分析时，请导入有权使用的视频文件。</p>}
            {embedded?.id===advice.work.id && <div><iframe title="抖音参考视频" src={embedded.url} sandbox="allow-scripts allow-same-origin" allow="fullscreen" allowFullScreen referrerPolicy="no-referrer" style={{width:'100%',height:480,border:0}}/><p>来自抖音 · 如播放器提示不可用，请换一条参考。需要逐帧分析时，请导入有权使用的视频文件。</p><Button variant="ghost" onClick={()=>setEmbedded(undefined)}>关闭预览</Button></div>}
            {recommendations!.items.length>1 && <Button variant="ghost" disabled={disabled} onClick={() => { setEmbedded(undefined); setCandidate((candidate+1)%recommendations!.items.length); setReferenceId(''); }}>换一条看看</Button>}
            {advice.work.url && <a href={advice.work.url} target="_blank" rel="noreferrer">原作品与来源</a>}
          </div>}
        </>}
        </>}
      </section>}
      {step === 'preference' && <section>
        <h3 ref={heading} tabIndex={-1}>{script ? '沿用这份脚本，准备视频分镜' : '参考与想法已带入'}</h3>
        <p>{script ? '已有文案会带入分镜，只需调整这次的制作要求。' : '已有想法已带入，可直接修改。片段和借鉴重点可按需调整。'}</p>
        {reference?.filePath ? <VideoReferenceSetup key={reference.id} taskId={task.id} reference={reference} selection={selection} disabled={disabled} onChange={setSelection}/> : <p role="alert">参考文件不可用，请更换参考。</p>}
        <Button variant="outline" loading={inspecting} disabled={disabled||!selection||!reference?.filePath} onClick={()=>void run(async()=>{
          setInspecting(true);
          try {const record=await window.gravity.guidedVideo.inspectReference(task.id,referenceId,selection!,!!referenceBrief);if(alive.current)setReferenceAnalyses(old=>[record,...old.filter(r=>!sameReference(r))]);}
          finally {if(alive.current)setInspecting(false);}
        })}>{inspecting?'正在拆解参考…':referenceBrief?'重新分析这段参考':'看看这段参考怎么拍的'}</Button>
        {inspecting&&<p role="status">{progress||'正在读取所选片段的画面、声音与动作…'}</p>}
        {referenceBrief&&<VideoReferenceInsights brief={referenceBrief} value={input} disabled={disabled} onBorrow={setInput}/>}
        <label htmlFor="guided-preference">这次想怎么做</label><Textarea id="guided-preference" value={input} onChange={e => setInput(e.target.value)} disabled={disabled} maxLength={2000} rows={3} placeholder="例如：保留慢慢靠近的镜头，把场景换成下班后的厨房。"/>
        <div className="guided-video-actions"><Button loading={busy&&retryPlan} disabled={disabled||!selection||!reference?.filePath} onClick={() => void run(async () => { await prepare(); })}>{busy&&retryPlan?'正在整理分镜…':'整理脚本与分镜'}</Button>{plan&&<Button variant="ghost" disabled={disabled} onClick={()=>back('plan')}>返回已有分镜</Button>}<Button variant="ghost" disabled={disabled} onClick={() => back('reference')}>更换参考</Button></div>
        {busy&&retryPlan&&<p role="status">{progress||'正在整理脚本与分镜，请稍候。'}</p>}
        <p className="guided-video-note">这一步只分析参考、整理方案，不生成视频。当前试片为无声画面。</p>
      </section>}
      {contextChanged && ['plan','trial','final'].includes(step) && <p role="status">参考或要求已修改，请<Button variant="link" onClick={()=>back('preference')}>更新分镜</Button>后再制作。</p>}
      {step==='plan'&&!plan&&<section><h3 ref={heading} tabIndex={-1}>确认脚本与分镜</h3><p>还没有分镜。先确认参考与想法，再整理脚本。</p><Button variant="outline" onClick={()=>back(referenceStep)}>查看参考与想法</Button></section>}
      {step==='trial'&&!productionTrials.length&&(!plan||!job)&&<section><h3 ref={heading} tabIndex={-1}>试片尚未开始</h3><p>先确认脚本与分镜，再由你点击开始试片。</p><Button variant="outline" onClick={()=>back(plan?'plan':referenceStep)}>{plan?'查看脚本与分镜':'查看参考与想法'}</Button></section>}
      {step === 'plan' && plan && <section>
        <h3 ref={heading} tabIndex={-1}>确认脚本与分镜</h3><p>{plan.outline.understanding}</p>{plan.outline.perspective && <p>摄影机视角：{CREATIVE_CAMERA_LABELS[plan.outline.perspective.camera]}。{plan.outline.perspective.basis}</p>}
        {plan.referenceBrief?.mode==='frames'&&<p role="status">{plan.referenceBrief.notice}</p>}
        <p className="guided-video-changes"><PencilLine size={18} aria-hidden="true"/><span><strong>本次调整：</strong>{plan.outline.changes}</span></p>
        {plan.outline.match && <dl className="guided-video-summary"><div><dt><Clapperboard size={18} aria-hidden="true"/>画面</dt><dd>{plan.outline.match.look}</dd></div><div><dt><Move size={18} aria-hidden="true"/>镜头与动作</dt><dd>{plan.outline.match.camera}；{plan.outline.match.action}</dd></div><div><dt><Music2 size={18} aria-hidden="true"/>声音</dt><dd>{hasSpeech?'台词已写入下方脚本；当前试片只制作画面，声音尚未制作。':'当前为无声试片；台词先在镜头旁一起商讨，确认后写入脚本。'}</dd></div></dl>}
        {!!plan.repairIssues?.length&&<div role="alert"><p>旧稿需要重新整理：{plan.repairIssues.join("；")}。未确认的旧台词已移出当前脚本，原稿保留。</p><Button variant="outline" disabled={disabled} onClick={()=>void run(async()=>{await prepare("清理旧稿冲突，依据用户原话与当前参考重新整理；不恢复未经确认的台词和背景。");})}>重新整理分镜</Button></div>}
        {!plan.selection && <p role="alert">这份旧方案缺少参考片段，请在“修改参考与要求”中补充后重新整理。</p>}
        {videoModel==='wan3.0-video'&&<WanAvailabilityNotice service={wanService}/>}<label htmlFor="guided-video-model">视频模型</label><select id="guided-video-model" value={videoModel} disabled={disabled} onChange={e=>{setVideoModel(e.target.value as 'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video');setJob(undefined);}}><option value="MiniMax-H3-Lite">H3 Lite · 480P 快速预览</option><option value="MiniMax-H3">MiniMax H3 · 768P</option><option value="wan3.0-video" disabled={!wanService.available}>Wan 3.0 · 720P{wanService.available?'':'（暂不可用）'}</option></select>
        <article className="guided-video-shot">
          <h4>{shot===0?'先试这个镜头':`接下来的镜头 ${shot+1}`}：{selectedShot?.title}</h4>
          <p>{selectedShot?.camera&&<strong>{CREATIVE_CAMERA_LABELS[selectedShot.camera]} · </strong>}{selectedShot?.picture}</p>
          {selectedShot?.referenceUse&&<div className="guided-video-reference-use"><p><strong>这镜怎么借鉴：</strong>{selectedShot.referenceUse}</p>{!!selectedShot.referenceEvidenceIds?.length&&<p>参考依据：{selectedShot.referenceEvidenceIds.flatMap(id=>plan.referenceBrief?.evidence.find(e=>e.id===id)??[]).map(e=>referenceTime(e.start,e.end)).join('、')}</p>}</div>}
          <GuidedSpeechEditor key={plan.id+':'+shot} plan={plan} shot={shot} input={speechInputs[shot]} disabled={disabled||stale||contextChanged} error={error} onChange={value=>setSpeechInputs(old=>({...old,[shot]:value}))} onDraft={draftSpeech} onConfirm={confirmSpeech}/>
          <p>第 {shot+1} / {plan.outline.shots.length} 个镜头 · 6 秒</p>
          <div className="guided-video-actions"><Button variant="ghost" disabled={shot===0} onClick={() => setShot(shot-1)}>上一镜</Button><Button variant="ghost" disabled={shot===plan.outline.shots.length-1} onClick={() => setShot(shot+1)}>下一镜</Button></div>
        </article>
        {feedbackReceipt&&<p role="status" className="guided-video-receipt">{feedbackReceipt}</p>}
        <label htmlFor="guided-plan-feedback">哪里和你想的不一样？</label><VideoFeedbackSuggestions task={task} guidance={guidance} plan={plan} shotIndex={shot} value={input} disabled={disabled} onChange={setInput}/><p id="guided-plan-feedback-help" className="guided-video-feedback-help">点一个方向，或直接说感受。系统会整理成具体镜头要求，没提到的部分保持原样。</p><Textarea ref={feedbackField} className="guided-video-feedback" aria-describedby="guided-plan-feedback-help" id="guided-plan-feedback" value={input} onChange={e => setInput(e.target.value)} disabled={disabled} maxLength={2000} rows={6} placeholder="例如：这个镜头像别人拍我，想要自己拿手机记录的感觉。只改这一镜，其他保持原样。"/>
        <div className="guided-video-actions">{input.trim()&&!appliedFeedback ? <>
          <Button loading={busy&&startAfterPlan} disabled={disabled||stale||contextChanged||!plan.selection||!plan.outline.match||(videoModel==='wan3.0-video'&&!wanService.available)} onClick={()=>void run(()=>adjustAndTrial(input.trim()))}>{busy&&startAfterPlan?'正在调整并准备试片…':'调整并做 6 秒试片'}</Button>
          <Button variant="outline" loading={busy&&retryPlan&&!startAfterPlan} disabled={disabled||stale||contextChanged} onClick={() => void run(() => prepare(input.trim()).then(()=>{}))}>{busy&&retryPlan&&!startAfterPlan?'正在调整方案…':'只调整方案'}</Button>
        </> : <Button loading={busy&&startAfterPlan} disabled={disabled||stale||contextChanged||!plan.selection||!plan.outline.match} onClick={() => { if(job){setStep('trial');return;} void run(async () => { const next = await window.gravity.guidedVideo.start(task.id,plan.id,videoModel); if (alive.current) { setJob(next); setStep('trial'); } }); }}>{busy&&startAfterPlan?'正在开始试片…':job?'回到这版试片':'确认分镜，开始 6 秒试片'}</Button>}<Button variant="ghost" disabled={disabled} onClick={() => back('preference')}>修改参考与要求</Button></div>
        {appliedFeedback&&<p role="status">这条意见已经应用，可以直接开始试片。</p>}
        {error&&(retryPlan||startAfterPlan)&&<div role="alert" className="guided-video-failure"><strong>{retryPlan?'这次修改未能完成，原方案仍保留。':'试片未能开始，调整后的方案已保留。'}</strong><p>{error.startsWith('镜头偏离创作要求')?'动作或创作要求的核对没有通过，可以查看原因后重试。':error.length>100?error.slice(0,100)+'…':error}</p>{error.length>100&&<details><summary>查看具体原因</summary><p>{error}</p></details>}</div>}
        {busy&&retryPlan&&<p role="status">{progress||'正在按你的意见调整脚本与分镜，请稍候。'}</p>}
        <p className="guided-video-note">每版试片成功保存并交付计 1 次；重做后的新版本另计 1 次，无需等到确认。试片 6 秒、无声。认可后再制作其余 {plan.outline.shots.length-1} 个镜头。</p>
        <details><summary>制作说明与限制</summary><p>竖屏 9:16 · {videoModel==='wan3.0-video'?'720P':'768P'}。将发送选定的视频片段和参考图，请确认可以用于本次制作。</p><p>{plan.outline.match?.limits}</p></details>
        {!!plan.referenceImages?.length && <section><h4>已自动选好参考画面</h4><div className="guided-video-frames">{plan.outline.shots[shot]?.referenceFrameTimes?.map((time,index)=>{const frame=plan.referenceImages?.find(f=>f.time===time);return frame && <figure key={time}><img src={fileUrl(frame.path)} alt={`将发送的${index===0?'构图':'外观'}参考图`}/><figcaption>{index===0?'构图':'外观'} · {time.toFixed(2)} 秒</figcaption></figure>;})}</div><p>这些图片会随视频片段一起发送。想换画面，可在上方输入“改用 3 秒的画面”并调整方案。</p></section>}
        {plan.referenceBrief&&<details><summary>查看参考拆解</summary><VideoReferenceInsights brief={plan.referenceBrief}/></details>}
        <details><summary>看参考采样与提示词依据</summary><p>{plan.referenceBrief?.notice??'仅分析所选片段的离散画面；声音和连续动作尚未核对。'}下方提示词是根据观察重建的创作建议，不是原作者提示词。</p>{plan.referenceEvidence && <p>已读取 {plan.frames.length} 个采样画面，观察记录已随方案保存。</p>}<div className="guided-video-frames">{plan.frames.map(f => <figure key={f.time}><img src={fileUrl(f.path)} alt={`参考视频 ${f.time.toFixed(2)} 秒采样`}/><figcaption>{f.time.toFixed(2)} 秒</figcaption></figure>)}</div><p>{plan.analysis.limits}</p><p>{plan.outline.continuity}</p>{plan.outline.shots.map((s,i) => <p key={i}>{s.prompt}</p>)}</details>
      </section>}
      {step !== 'trial' && productionTrials.length>0 && <Button variant="outline" onClick={()=>back('trial')}>查看已保存的自动制作试片</Button>}
      {step === 'trial' && productionTrials.length>0 && <section aria-label="自动制作试片">
        <h3 ref={heading} tabIndex={-1}>{productionTrials[0].title}</h3>
        <p>先播放看看视角、动作和声音是否符合你的想法。这版尚未确认，不会自动开始完整制作。</p>
        <GuidedVideoPlayer taskId={task.id} assetId={productionTrials[0].id} filePath={productionTrials[0].filePath} label={productionTrials[0].title}/>
        {productionTrials[0].body&&<details><summary>查看这版试片的说明与核对结果</summary><p className="guided-video-script">{productionTrials[0].body}</p></details>}
        {productionTrials.length>1&&<details><summary>查看之前的自动制作试片</summary>{productionTrials.slice(1).map(trial=><div key={trial.id}><h4>{trial.title}</h4><GuidedVideoPlayer taskId={task.id} assetId={trial.id} filePath={trial.filePath} label={trial.title}/></div>)}</details>}
      </section>}
      {step === 'trial' && !productionTrials.length && plan && job && <section>
        <h3 ref={heading} tabIndex={-1}>{complete?'镜头齐了，接起来看一遍':sampleReady?'先看看，这是不是你要的感觉？':active?'正在把第一个画面做出来':'试片还没有完成'}</h3>
        <div className="guided-effect-players">{sampleReady && references.find(r=>r.id===plan.referenceId)?.filePath && <div className="guided-effect-reference"><h4>选定的参考片段</h4><GuidedVideoPlayer taskId={task.id} assetId={plan.referenceId} filePath={references.find(r=>r.id===plan.referenceId)!.filePath!} range={plan.selection} region={plan.selection?.region} label="验收参考片段"/></div>}
        {sampleReady && sample.result?.filePath && sample.result.assetId && <div><h4>这版试片</h4><GuidedVideoPlayer taskId={task.id} assetId={sample.result.assetId} filePath={sample.result.filePath} label="六秒试片"/></div>}</div>
        {active && <><p role="status">{job?.message || '视频正在生成，结果会保存在这个任务中。'}</p><Button variant="outline" onClick={() => void window.gravity.mediaJobs.pause(job!.id).catch(e => setError(referenceError(e)))}>暂停后续镜头</Button></>}
        {sampleReady && job && <EffectJudgment plan={plan} judgments={judgments} review={review} disabled={disabled||stale||contextChanged}
          onJudge={async(aspect,verdict)=>{let saved=false;await run(async()=>{const value=await window.gravity.guidedVideo.judge(task.id,plan.id,job.id,aspect,verdict);if(alive.current){setJudgments(old=>[value,...old.filter(j=>j.aspect!==aspect)]);saved=true;}});return saved;}}
          onReview={()=>run(async()=>{const value=await window.gravity.guidedVideo.review(task.id,plan.id,job.id);if(alive.current)setReview(value);})}
          onFeedback={text=>setInput(input.trim()?input+'\n'+text:text)}/ >}
        {!active && job && !complete && <>
          {failureReason && <div role="alert" className="guided-video-failure"><strong>上次未能继续的原因</strong><p>{failureReason}</p></div>}
          <VideoQuotaSummary revision={job.updatedAt}/>
          {sampleReady && !job.sampleApproved ? <><p>三项效果都确认接近后再继续。会保留这段试片，再生成 {job.pages.length-1} 个镜头，中间镜头不单独扣额度，完整视频成功保存后再计 1 次。</p><Button disabled={busy||!!plan.repairIssues?.length||stale||contextChanged||pendingFeedback||!accepted} onClick={() => void run(async () => { const next = await window.gravity.guidedVideo.continue(task.id,plan.id,job.id,true); if (alive.current) setJob(next); })}>这个感觉对了，继续其余镜头</Button></> : <><p>{failureReason ? '已完成的素材仍保留；处理上述原因后再重试。' : job.message || '上次制作尚未完成，已完成的镜头仍保留。'}</p><Button disabled={busy||!!plan.repairIssues?.length||stale||contextChanged||pendingFeedback||(!!sampleReady&&!accepted)} onClick={() => void run(async () => { const next = await window.gravity.guidedVideo.continue(task.id,plan.id,job.id,false); if (alive.current) setJob(next); })}>{!sampleReady?'重试未完成的试片':'继续未完成的镜头'}</Button></>}
        </>}
        {!active && <><label htmlFor="guided-trial-feedback">想改哪里？说一句就好</label><VideoFeedbackSuggestions task={task} guidance={guidance} plan={plan} shotIndex={0} value={input} disabled={busy} onChange={setInput}/><p id="guided-trial-feedback-help" className="guided-video-feedback-help">说说哪里不像你想要的，不用写专业提示词。</p><Textarea ref={feedbackField} className="guided-video-feedback" aria-describedby="guided-trial-feedback-help" id="guided-trial-feedback" value={input} onChange={e => setInput(e.target.value)} disabled={busy} maxLength={2000} rows={6} placeholder="例如：动作有点别扭，想自然一点；别拍到脸。"/>{input.trim()&&!appliedFeedback && <Button loading={busy&&retryPlan} disabled={busy||stale||contextChanged} onClick={() => void run(async () => { await prepare(input.trim()); })}>先调整方案，再决定是否重做</Button>}</>}
        {complete && <><p>镜头已齐，可到完整制作中拼接保存。</p><Button onClick={()=>back('final')}>查看完整制作</Button></>}
        <Button variant="ghost" onClick={() => back('plan')}>回看镜头方案</Button>
      </section>}
      {step==='final'&&<section>
        <h3 ref={heading} tabIndex={-1}>完整制作</h3>
        {!plan ? <><p>先整理脚本与分镜，再制作试片。</p><Button variant="outline" onClick={()=>back(referenceStep)}>查看参考与想法</Button></> : <>
          <p>{complete?'所有镜头已生成，可以拼接保存。':job?.sampleApproved?'保留已完成的镜头，接着制作剩余部分。':'先完成试片并确认三项画面效果，再制作其余镜头。'}</p>
          <ol className="guided-video-production-list">{plan.outline.shots.map((s,i)=>{
            const page=job?.pages.find(p=>p.index===i);
            const status=page?.state==='succeeded'&&page.result?.ok&&!page.result.placeholder?'已完成':page?.state==='running'?'制作中':page?.state==='failed'||page?.state==='interrupted'?'待重试':'待制作';
            return <li key={i}><span>{i+1}. {s.title}</span><strong>{status}</strong></li>;
          })}</ol>
          {hasSpeech&&<p className="guided-video-note">台词已保存在脚本中；本流程生成和拼接的仍是无声画面，声音待制作。</p>}
          {!job?.sampleApproved&&!complete&&<Button variant="outline" onClick={()=>back(job?'trial':'plan')}>{job?'查看并确认试片':'查看脚本与分镜'}</Button>}
          {active&&<><p role="status">{job?.message||'镜头正在制作，结果会保留在当前任务中。'}</p><Button variant="outline" onClick={()=>void window.gravity.mediaJobs.pause(job!.id).catch(e=>setError(referenceError(e)))}>暂停后续镜头</Button></>}
          {pendingFeedback&&<p role="status">还有修改意见未应用，请先回到脚本或试片处理。</p>}
          {!active&&job?.sampleApproved&&!complete&&<>
            {failureReason&&<p role="alert">{failureReason}</p>}
            <Button disabled={busy||!!plan.repairIssues?.length||stale||contextChanged||pendingFeedback||!accepted} onClick={()=>void run(async()=>{const next=await window.gravity.guidedVideo.continue(task.id,plan.id,job.id,false);if(alive.current)setJob(next);})}>继续未完成的镜头</Button>
          </>}
          {complete&&<><p>拼接不会重新生成镜头，也不会发布。</p><Button disabled={disabled||stale||contextChanged||pendingFeedback||!accepted} onClick={()=>void compose()}>拼接并保存完整视频</Button><div className="guided-video-actions">{job?.pages.map(p=>p.result?.filePath&&<OpenInPlayer key={p.index} filePath={p.result.filePath} label={`查看镜头 ${p.index+1}`}/>)}</div></>}
          {finished&&<div role="status"><p>{hasSpeech?'画面视频已保存，台词声音仍待制作，尚未发布。':'完整视频已保存，尚未发布。'}</p><OpenInPlayer filePath={finished} label="查看完整视频"/>{onOpenTask&&<Button variant="outline" onClick={()=>onOpenTask(task.id)}>回到任务核对内容</Button>}</div>}
        </>}
      </section>}
    </>}
    {guidance && memory.status && <p className="guided-video-save" role="status">{memory.status}{memory.status.startsWith('保存失败') && <Button variant="ghost" onClick={()=>void memory.save()}>重试保存</Button>}</p>}
    {busy && <p role="status">{progress || '正在处理这一步，请稍候。已有结果会保留。'}</p>}
    {stale && <p role="alert">任务或创作方向已更新，请沿用当前参考重新整理分镜。</p>}
    {error && !(step==='plan'&&(retryPlan||startAfterPlan)) && <div role="alert"><p>{error}</p><Button variant="outline" disabled={disabled} onClick={() => void run(async () => { if (retryPlan) await prepare(step === 'preference' ? undefined : input.trim()); else if(await memory.save()) await load(true); })}>{retryPlan ? '重试整理镜头方案' : '重新载入已保存的进度'}</Button></div>}
  </div>;
}
