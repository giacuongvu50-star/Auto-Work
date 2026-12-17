import {cleanLegacyGuidedOutline,LEGACY_SCRIPT_REPAIR,parseReferenceRegion,referenceCropFilter} from '@gravity/core';
import {nextVideoRound} from '../usage/videoBilling';
import { inspectGuidedReference, type GuidedReferenceRecord } from '../../research/references/guidedReference';
import type { VideoReferenceBrief } from '@gravity/core';
import { creativeIntentContext, readCreativeIntent, playbackReference, guidedFeedbackApplied } from '@gravity/core';
import { draftGuidedSpeech, parseGuidedSpeechBrief, type GuidedSpeechBrief, type GuidedSpeechInput, type GuidedSpeechState } from '@gravity/core';
import { prepareReferenceFrames, type VideoReferenceFrame } from './videoReferenceFrames';
import { app } from 'electron';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { genId, parseVideoEffectSelection, parseVideoEffectMatch, parseVideoEffectComparison, videoEffectReviewPrompt, VIDEO_EFFECT_ASPECTS, type VideoEffectSelection, type VideoEffectAspect, type VideoEffectComparison, planGuidedVideo, guidedShotPrompt, videoPresetForQuality, type CreativeGuidance, type CreativeAnalysis, type GuidedVideoOutline, type Asset } from '@gravity/core';
import { secureHandle } from '../../ipcSecurity';
import { getActiveProfileId, getPlanTask, listAssets, addAsset, getContent } from '../../repo';
import { assertSessionWork } from '../../sessionWork';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { sampleReaVideo } from './reaVideo';
import type { ReaVideoEvidence } from './reaVideoCapture';
import { readCreativeGuidance, visionJson } from '../reference/referenceCreative';
import {getMiniMaxAccess as getMiniMaxKey} from '../providers/minimaxAccess';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';
import { trackGeneration } from '../usage/generationActivity';
import { runVideoEncoder } from './explainerRender';
import { prepareEffectClip, effectComparisonSheet, videoEffectHash } from './videoEffectMedia';
import type { MediaQueue, MediaJob } from '../usage/mediaQueue';

export interface GuidedVideoPlan {
  id: string; taskId: string; topic: string; guidance: CreativeGuidance;
  creativeContext?: string;
  referenceId: string; fingerprint: string; preference: string;
  analysis: CreativeAnalysis; frames: { time: number; path: string }[];
  selection?:VideoEffectSelection; referenceClip?:{path:string;sha256:string;duration:number};
  referenceImages?: VideoReferenceFrame[];
  latestFeedback?: string;
  userRevisions?: string[];
  speechStates?: Record<number,GuidedSpeechState>;
  speechConfirmed?: number[];
  repairIssues?: string[];
  outline: GuidedVideoOutline; referenceEvidence?: ReaVideoEvidence;
  referenceBrief?: VideoReferenceBrief;
}
export interface GuidedVideoJudgment { jobId:string; sampleAssetId:string; sampleHash:string; aspect:VideoEffectAspect; verdict:'close'|'different'|'uncertain'; note:string }
export interface GuidedVideoReview {jobId:string;sampleAssetId:string;sampleHash:string;items:VideoEffectComparison[]}
export interface GuidedVideoWorkspace {
  referenceId: string;
  selection?: VideoEffectSelection;
  preference: string;
  planFeedback: string;
  trialFeedback: string;
  planId?: string;
  speechInputs?: Record<number,GuidedSpeechInput>;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fingerprint = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

export function registerGuidedVideoIpc(queue: () => MediaQueue) {
  const locks = new Set<string>();
  const progress = new Map<string,string>();
  const previews = new Map<string, Promise<string>>();
  async function context(taskId: string) {
    assertSessionWork();
    const profile = getActiveProfileId(), task = await getPlanTask(taskId);
    if (!profile || !task || task.format !== 'video_script') throw Error('请选择当前工作空间的视频任务');
    const issue = await draftTaskError(task); if (issue) throw Error(issue);
    const check = () => { assertSessionWork(); if (profile !== getActiveProfileId()) throw Error('工作空间已切换，请回到原任务'); };
    const assets = await listAssets(); check();
    const guidance = readCreativeGuidance(assets, taskId, 'video');
    if (!guidance || guidance.platform !== task.channel) throw Error('请先聊聊想法并确认创作方向');
    return { profile, task, assets, guidance, check, root: join(app.getPath('userData'), 'assets', profile) };
  }
  function readPlan(assets: Asset[], taskId: string, id?: string) {
    const asset = assets.filter(a => a.taskId === taskId && a.tags?.includes('guided-video-plan') && (!id || a.id === id)).sort((a,b) => b.createdAt-a.createdAt)[0];
    if(!asset)return;
    const plan=JSON.parse(asset.body!) as GuidedVideoPlan;
    const records=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('guided-speech:'+plan.id)).sort((a,b)=>a.createdAt-b.createdAt);
    for(const record of records){
      const {shot,state}=JSON.parse(record.body!) as {shot:number;state:GuidedSpeechState};
      if(!plan.outline.shots[shot])continue;
      plan.speechStates={...plan.speechStates,[shot]:state};
      if(state.status==='confirmed'){
        plan.speechConfirmed=[...new Set([...(plan.speechConfirmed??[]),shot])];
        plan.outline.shots[shot].speech=state.text?{kind:state.brief.kind,speaker:'记录者',text:state.text}:null;
        plan.outline.shots[shot].speechRequested=false;
      }
    }
    const cleaned=cleanLegacyGuidedOutline(plan.outline,plan.speechConfirmed);
    plan.outline=cleaned.outline;plan.repairIssues=cleaned.issues;
    return plan;
  }
  async function validPlan(c: Awaited<ReturnType<typeof context>>, id: string, revising = false) {
    const plan = readPlan(c.assets, c.task.id, id);
    if (!plan || readPlan(c.assets, c.task.id)?.id !== id || plan.topic !== c.task.topic || !equal(plan.guidance, c.guidance)) throw Error('方向或方案已改变，请先确认当前方案');
    if(!revising&&plan.repairIssues?.length)throw Error(LEGACY_SCRIPT_REPAIR);
    if(!revising){
      const saved=c.assets.filter(a=>a.taskId===c.task.id&&a.tags?.includes('guided-video-workspace')).sort((a,b)=>b.createdAt-a.createdAt)[0];
      const workspace=saved?.body?JSON.parse(saved.body) as GuidedVideoWorkspace:undefined;
      if(workspace?.selection&&(workspace.referenceId!==plan.referenceId||!equal(parseVideoEffectSelection(workspace.selection),parseVideoEffectSelection(plan.selection))))throw Error('参考选区或片段已改变，请先按当前参考重新整理分镜');
    }
    if(!revising && plan.creativeContext !== undefined && plan.creativeContext !== creativeIntentContext(c.assets,c.profile,c.task.id))throw Error('创作想法已改变，请先按最新要求重新整理镜头方案');
    const ref = c.assets.find(a => a.id === plan.referenceId && a.source === 'reference' && a.type === 'video');
    const path = await checkedAssetPath(c.root, ref?.filePath);
    if (fingerprint(path) !== plan.fingerprint) throw Error('参考文件已改变，请重新分析');
    if(!plan.selection || !plan.referenceClip || !plan.outline.match)throw Error('旧方案尚未确认参考片段和效果目标，请重新整理');
    parseVideoEffectSelection(plan.selection); parseVideoEffectMatch(plan.outline.match);
    const clip=await checkedAssetPath(c.root,plan.referenceClip.path);
    if(fingerprint(clip)!==plan.referenceClip.sha256)throw Error('参考片段已改变，请重新整理');
    c.check(); return plan;
  }
  async function locked<T>(taskId: string, action: (c: Awaited<ReturnType<typeof context>>) => Promise<T>) {
    const c = await context(taskId), key = c.profile + ':' + taskId;
    if (locks.has(key)) throw Error('正在处理上一句话，请稍候');
    locks.add(key);
    try { return await action(c); } finally { locks.delete(key); progress.delete(key); }
  }
  async function inspectReference(c:Awaited<ReturnType<typeof context>>,referenceId:string,selection:VideoEffectSelection,dir:string,refresh=false) {
    if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
    const key=getMiniMaxKey();if(!key)throw Error('请先配置视觉分析服务');
    const ref=c.assets.find(a=>a.id===referenceId&&a.source==='reference'&&a.type==='video');
    if(ref&&playbackReference(ref))throw Error('请使用可读取的视频文件分析连续动作。');
    const path=await checkedAssetPath(c.root,ref?.filePath),hash=fingerprint(path);
    mkdirSync(dir,{recursive:true});
    const record=await inspectGuidedReference({referenceId,path,hash,selection,root:c.root,dir,assets:c.assets,key,check:c.check,refresh,report:message=>{c.check();progress.set(c.profile+':'+c.task.id,message);}});
    if(fingerprint(path)!==hash)throw Error('参考文件已改变，请重新分析');
    c.check();
    // Save before planning, so a script failure does not repeat media analysis on retry.
    if(!c.assets.some(a=>a.tags?.includes('guided-reference-analysis')&&a.body===JSON.stringify(record)))
      await addAsset({id:genId('reference_analysis'),taskId:c.task.id,profileId:c.profile,kind:'generated',type:'text',title:'参考片段拆解',body:JSON.stringify(record),tags:['guided-reference-analysis'],createdAt:Date.now()});
    c.check();return record;
  }
  secureHandle('guided-video:inspect-reference',(_e,taskId:string,referenceId:string,selection:VideoEffectSelection,refresh=false)=>trackGeneration(()=>locked(taskId,async c=>{
    if(typeof refresh!=='boolean')throw Error('分析请求无效');
    return inspectReference(c,referenceId,parseVideoEffectSelection(selection),join(c.root,genId('reference_analysis')),refresh);
  }))());
  secureHandle('guided-video:preview', async (_e, taskId: string, assetId: string, regionInput?:unknown) => {
    const region=parseReferenceRegion(regionInput);
    assertSessionWork();
    const profile=getActiveProfileId(),task=await getPlanTask(taskId);
    if(!profile||!task||task.format!=='video_script')throw Error('请选择当前工作空间的视频任务');
    const c={profile,assets:await listAssets(),root:join(app.getPath('userData'),'assets',profile),check:()=>{assertSessionWork();if(profile!==getActiveProfileId())throw Error('工作空间已切换');}};
    c.check();
    const asset = c.assets.find(a => a.id === assetId && a.type === 'video' && (a.source === 'reference' || a.taskId === taskId));
    const path = await checkedAssetPath(c.root,asset?.filePath), sourceHash=fingerprint(path);
    const hash=region?createHash('sha256').update(JSON.stringify({sourceHash,region})).digest('hex'):sourceHash;
    const dir = join(c.root,'guided-video-previews'), output = join(dir,hash+'.webm');
    const cacheKey = c.profile+':'+hash;
    if (!existsSync(output)) {
      let pending = previews.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          mkdirSync(dir,{recursive:true});
          await runVideoEncoder(['-i',path,'-vf',referenceCropFilter(region)+'scale=640:-2','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','0','-crf','38','-c:a','libopus',hash+'.partial.webm'],dir);
          renameSync(join(dir,hash+'.partial.webm'),output); return output;
        })().finally(() => previews.delete(cacheKey));
        previews.set(cacheKey,pending);
      }
      await pending;
    }
    c.check(); return checkedAssetPath(c.root,output);
  });
  secureHandle('guided-video:state', async (_e, taskId: string) => {
    const c = await context(taskId), plan = readPlan(c.assets, taskId);
    const jobs = plan ? queue().list(c.profile).filter(j => j.taskId === taskId && j.pages.some(p => p.input.guidedPlanId === plan.id)) : [];
    const completed = c.assets.find(a => a.taskId === taskId && a.type === 'video' && a.tags?.includes('story-job:'+jobs.at(-1)?.id));
    const finished = completed?.filePath ? await checkedAssetPath(c.root,completed.filePath) : undefined;
    c.check();
    const records=c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('video-effect:'+plan?.id)).sort((a,b)=>b.createdAt-a.createdAt);
    const currentSample=jobs.at(-1)?.pages.find(p=>p.index===jobs.at(-1)?.sampleIndex)?.result?.assetId;
    const judgments=records.filter(a=>a.tags?.includes('effect-judgment')).map(a=>JSON.parse(a.body!) as GuidedVideoJudgment).filter(j=>j.jobId===jobs.at(-1)?.id&&j.sampleAssetId===currentSample);
    const review=records.filter(a=>a.tags?.includes('effect-review')).map(a=>JSON.parse(a.body!) as GuidedVideoReview).find(r=>r.jobId===jobs.at(-1)?.id&&r.sampleAssetId===currentSample);
    const workspaceAsset=c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('guided-video-workspace')).sort((a,b)=>b.createdAt-a.createdAt)[0];
    const workspace=workspaceAsset?.body ? JSON.parse(workspaceAsset.body) as GuidedVideoWorkspace : undefined;
    const content=c.task.contentId?await getContent(c.task.contentId):undefined;c.check();
    const script=content?.taskId===taskId&&(!content.profileId||content.profileId===c.profile)?content.variants[0]:undefined;
    const referenceAnalyses=c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('guided-reference-analysis')).sort((a,b)=>b.createdAt-a.createdAt).slice(0,20).flatMap(a=>{try{return [JSON.parse(a.body!) as GuidedReferenceRecord];}catch{return [];}});
    const productionTrials = (await Promise.all(c.assets.filter(a=>a.profileId===c.profile&&a.taskId===taskId&&a.kind==='generated'&&a.type==='video'&&a.tags?.includes('production-trial')&&a.filePath).sort((a,b)=>b.createdAt-a.createdAt).slice(0,6).map(async a=>{
      try { return {id:a.id,title:a.title,body:a.body,createdAt:a.createdAt,filePath:await checkedAssetPath(c.root,a.filePath!)}; }
      catch { return null; }
    }))).filter((a):a is NonNullable<typeof a>=>a!==null);
    c.check();
    return { plan, workspace, script, referenceAnalyses, productionTrials, judgments, review, progress: progress.get(c.profile+':'+taskId), stale: !!plan && (plan.topic !== c.task.topic || !equal(plan.guidance, c.guidance)), jobs, finished };
  });
  secureHandle('guided-video:save-workspace', async (_e, taskId:string, value:GuidedVideoWorkspace) => {
    const c=await context(taskId);
    if(!value||['referenceId','preference','planFeedback','trialFeedback'].some(k=>typeof value[k as keyof GuidedVideoWorkspace]!=='string')||[value.preference,value.planFeedback,value.trialFeedback].some(s=>s.length>2000)||value.referenceId.length>200||value.planId!==undefined&&(typeof value.planId!=='string'||value.planId.length>200))throw Error('未能保存，请将修改意见控制在2000字以内');
    if(value.referenceId&&!c.assets.some(a=>a.id===value.referenceId&&a.type==='video'&&a.source==='reference'))throw Error('参考已不可用，请重新选择');
    if(value.speechInputs && (typeof value.speechInputs!=='object'||Object.entries(value.speechInputs).some(([key,v])=>!['0','1','2','3'].includes(key)||!v||typeof v.idea!=='string'||v.idea.length>2000||typeof v.text!=='string'||v.text.length>500||!['casual','light','plain'].includes(v.tone)||!['dialogue','voiceover'].includes(v.kind))))throw Error('台词想法未能保存，请检查输入长度');
    const workspace:GuidedVideoWorkspace={referenceId:value.referenceId,preference:value.preference,planFeedback:value.planFeedback,trialFeedback:value.trialFeedback,...(value.speechInputs?{speechInputs:value.speechInputs}:{}),...(value.planId?{planId:value.planId}:{}),...(value.selection?{selection:parseVideoEffectSelection(value.selection)}:{})};
    const latest=c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('guided-video-workspace')).sort((a,b)=>b.createdAt-a.createdAt)[0];
    if(latest?.body===JSON.stringify(workspace))return;
    c.check();
    await addAsset({id:genId('video_workspace'),taskId,profileId:c.profile,kind:'generated',type:'text',title:c.task.topic+' · 视频制作进度',body:JSON.stringify(workspace),tags:['guided-video-workspace'],createdAt:Math.max(Date.now(),...c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('guided-video-workspace')).map(a=>a.createdAt+1))});
    c.check();
  });
  async function speechContext(c:Awaited<ReturnType<typeof context>>,planId:string,shot:number) {
    if(queue().list(c.profile).some(j=>j.taskId===c.task.id&&(['running','queued'].includes(j.state)||j.pages.some(p=>p.state==='running'))))throw Error('请等当前镜头完成后再调整');
    const plan=await validPlan(c,planId);
    if(!Number.isInteger(shot)||shot<0||!plan.outline.shots[shot])throw Error('镜头已改变，请重新打开');
    return plan;
  }
  async function saveSpeech(c:Awaited<ReturnType<typeof context>>,planId:string,shot:number,state:GuidedSpeechState) {
    const fresh=await context(c.task.id);c.check();await speechContext(fresh,planId,shot);
    await addAsset({id:genId('speech'),taskId:c.task.id,profileId:c.profile,kind:'generated',type:'text',title:`第${shot+1}镜 · 台词${state.status==='confirmed'?'已确认':'待选择'}`,tags:['guided-speech:'+planId],body:JSON.stringify({shot,state}),createdAt:Math.max(Date.now(),...fresh.assets.filter(a=>a.tags?.includes('guided-speech:'+planId)).map(a=>a.createdAt+1))});
    const saved=await context(c.task.id);c.check();return readPlan(saved.assets,c.task.id,planId)!;
  }
  secureHandle('guided-video:draft-speech',(_e,taskId:string,planId:string,shot:number,input:GuidedSpeechBrief)=>trackGeneration(()=>locked(taskId,async c=>{
    const brief=parseGuidedSpeechBrief(input),plan=await speechContext(c,planId,shot);
    if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
    const options=await draftGuidedSpeech(currentProvider(),{brief,shot:plan.outline.shots[shot],analysis:plan.analysis,taskIntentAndPreference:[readCreativeIntent(c.assets,c.profile,c.task.id),plan.preference].filter(Boolean).join('\n'),userRevisions:plan.userRevisions,previous:plan.speechStates?.[shot]?.options});
    c.check();return saveSpeech(c,planId,shot,{id:genId('speech_draft'),brief,options,status:'draft',text:''});
  }))());
  secureHandle('guided-video:confirm-speech',(_e,taskId:string,planId:string,shot:number,draftId:string|null,text:string|null)=>locked(taskId,async c=>{
    const plan=await speechContext(c,planId,shot),draft=plan.speechStates?.[shot];
    if(text!==null&&(typeof text!=='string'||!text.trim()||text.length>500))throw Error('请填写要使用的台词，最多500字');
    if(text!==null&&(!draft||draft.id!==draftId))throw Error('台词候选已改变，请重新选择');
    if(draft?.status==='confirmed'&&draft.text===(text?.trim()??''))return plan;
    return saveSpeech(c,planId,shot,{id:draft?.id??genId('speech_draft'),brief:draft?.brief??{idea:'本镜不说话',tone:'casual',kind:'dialogue'},options:draft?.options??[],status:'confirmed',text:text?.trim()??''});
  }));
  secureHandle('guided-video:plan', (_e, taskId: string, referenceId: string, preference: string, previousId?: string, feedback?: string, selectionInput?:VideoEffectSelection) => trackGeneration(() => locked(taskId, async c => {
    if (typeof preference !== 'string' || !preference.trim() || preference.length > 2000 || feedback !== undefined && (typeof feedback !== 'string' || !feedback.trim() || feedback.length > 2000)) throw Error('请用2000字以内说说想要的效果');
    if (queue().list(c.profile).some(j => j.taskId === taskId && (['queued','running'].includes(j.state) || j.pages.some(p => p.state === 'running')))) throw Error('请等当前镜头完成后再调整');
    if (!hasRealProvider()) throw Error(NO_PROVIDER_MSG);
    const key = getMiniMaxKey(); if (!key) throw Error('请先配置 MiniMax 视频与视觉分析服务');
    const ref = c.assets.find(a => a.id === referenceId && a.source === 'reference' && a.type === 'video');
    if(ref&&playbackReference(ref))throw Error('这条参考保存的是网页播放画面，可用于文案与画面拆解；连续动作效果复刻仍需可读取的视频片段。');
    const path = await checkedAssetPath(c.root, ref?.filePath), hash = fingerprint(path);
    const previous = previousId ? await validPlan(c, previousId, true) : undefined;
    const selection=parseVideoEffectSelection(selectionInput ?? previous?.selection);
    if(previous && !equal(selection,previous.selection))throw Error('片段已改变，请重新开始方案');
    if (previous && previous.referenceId !== referenceId) throw Error('参考已改变，请重新分析');
    if(previous&&!previous.repairIssues?.length&&guidedFeedbackApplied(feedback,previous.latestFeedback)&&preference===previous.preference&&previous.creativeContext===creativeIntentContext(c.assets,c.profile,c.task.id))return previous;
    const id = genId('video_plan'), dir = join(c.root, id); mkdirSync(dir, { recursive: true });
    const observed=await inspectReference(c,referenceId,selection,dir);
    const {analysis,frames,referenceEvidence,brief:referenceBrief}=observed;
    const report=(message:string)=>{c.check();progress.set(c.profile+':'+taskId,message);};
    const referenceClip=previous?.referenceClip ?? await prepareEffectClip(path,dir,selection); c.check();
    report('正在结合你的任务，把喜欢的感觉整理成镜头方案');
    const content=c.task.contentId?await getContent(c.task.contentId):undefined;c.check();
    const script=content?.taskId===taskId&&(!content.profileId||content.profileId===c.profile)?content.variants[0]:undefined;
    // Keep raw user revisions separate from generated summaries and scripts. Legacy plans
    // only saved the latest feedback; preserve that when continuing their revision chain.
    const priorRevisions = previous?.userRevisions ?? (previous?.latestFeedback ? [previous.latestFeedback] : []);
    const userRevisions = feedback && priorRevisions.at(-1) !== feedback ? [...priorRevisions, feedback] : priorRevisions;
    const confirmedSpeech=previous?.speechConfirmed?.flatMap(index=>{const speech=previous.outline.shots[index]?.speech;return speech?[{index,speech}]:[];});
    const outline = await planGuidedVideo(currentProvider(), { topic: c.task.topic, guidance: c.guidance, analysis, referenceBrief, preference: [readCreativeIntent(c.assets,c.profile,c.task.id),preference].filter(Boolean).join("\n"), userRevisions: priorRevisions, confirmedSpeech, script:script&&!previous?.repairIssues?.length?{title:script.title,body:script.body,mediaPlan:script.mediaPlan}:undefined, previous: previous?.outline, feedback, selection });
    report('正在从原视频导出选中的参考画面');
    const referenceImages=await prepareReferenceFrames(path,dir,outline.shots.flatMap(s=>s.referenceFrameTimes ?? []),selection.region);
    const fresh = await context(taskId); c.check();
    if (creativeIntentContext(fresh.assets,c.profile,c.task.id)!==creativeIntentContext(c.assets,c.profile,c.task.id)) throw Error('创作想法已更新，未保存旧要求下的镜头方案');
    if (fresh.task.topic !== c.task.topic || !equal(fresh.guidance, c.guidance) || fingerprint(path) !== hash) throw Error('任务或参考已改变，请重新整理方案');
    const speechConfirmed=previous?.speechConfirmed?.filter(index=>!!outline.shots[index]&&!outline.shots[index].speechRequested&&equal(outline.shots[index].speech,previous.outline.shots[index].speech))??[];
    const speechStates=Object.fromEntries(speechConfirmed.flatMap(index=>previous?.speechStates?.[index]?.status==='confirmed'?[[index,previous.speechStates[index]]]:[]));
    const plan: GuidedVideoPlan = { creativeContext:creativeIntentContext(c.assets,c.profile,c.task.id),id, taskId, topic: c.task.topic, guidance: c.guidance, referenceId, fingerprint: hash, preference, analysis, frames, outline, referenceEvidence, referenceBrief, selection, referenceClip, referenceImages, userRevisions, speechConfirmed, speechStates, ...(feedback?{latestFeedback:feedback}:{}) };
    await addAsset({ id, taskId, profileId: c.profile, kind: 'generated', type: 'text', title: c.task.topic + ' · 参考视频镜头方案', body: JSON.stringify(plan), tags: ['guided-video-plan'], createdAt: Math.max(Date.now(), ...c.assets.filter(a => a.taskId === taskId && a.tags?.includes('guided-video-plan')).map(a => a.createdAt+1)) });
    c.check(); return plan;
  }))());
  secureHandle('guided-video:start', (_e, taskId: string, planId: string, modelId='MiniMax-H3-Lite') => locked(taskId, async c => {
    if(!['MiniMax-H3','MiniMax-H3-Lite','wan3.0-video'].includes(modelId))throw Error('不支持的视频模型');
    const plan = await validPlan(c, planId);
    if (!getMiniMaxKey()) throw Error('请配置 MiniMax 视频服务；试片不使用占位结果');
    // 同一个方案只创建一个批次，响应丢失时可安全重新载入。
    const existing = queue().list(c.profile).find(j => j.taskId === taskId && j.pages.some(p => p.input.guidedPlanId === planId && p.input.modelId===modelId));
    if (existing) return existing;
    for (const old of queue().list(c.profile).filter(j => j.taskId === taskId && j.pages.some(p => typeof p.input.guidedPlanId === 'string'))) {
      if (old.pages.some(p => p.state === 'running') || ['running','queued'].includes(old.state)) throw Error('请等待当前镜头完成');
      if (['paused','interrupted'].includes(old.state)) queue().cancel(c.profile,old.id);
    }
    const content = c.task.contentId ? await getContent(c.task.contentId) : null; c.check();
    if (c.task.contentId && (!content || content.taskId !== taskId || !content.variants[0])) throw Error('任务内容已改变，请重新打开');
    return queue().start(c.profile, { billingRoundId:nextVideoRound(), taskId, variantId: content?.variants[0]?.id ?? 'default', kind: 'video', scope: 'story', sampleIndex: 0,
      pages: plan.outline.shots.map((_,index) => ({ index, input: { taskId, guidedPlanId: planId, guidedReferencePath:plan.referenceClip!.path, guidedReferenceHash:plan.referenceClip!.sha256, guidedReferenceImages: plan.outline.shots[index].referenceFrameTimes?.map(time=>{const frame=plan.referenceImages?.find(f=>f.time===time);if(!frame)throw Error('缺少参考图，请重新整理方案');return frame;}), prompt: guidedShotPrompt(plan.outline,index), ...(modelId==='MiniMax-H3-Lite'?{modelId,resolution:'480P'}:modelId==='wan3.0-video'?{modelId:'wan3.0-video',resolution:'720P'}:videoPresetForQuality('standard',true)), duration: 6, ratio: '9:16' } })) });
  }));
  async function trial(c:Awaited<ReturnType<typeof context>>,planId:string,jobId:string) {
    const plan=await validPlan(c,planId);
    const job=queue().list(c.profile).find(j=>j.id===jobId&&j.taskId===c.task.id&&j.pages.every(p=>p.input.guidedPlanId===planId));
    const sample=job?.pages.find(p=>p.index===job.sampleIndex);
    const asset=c.assets.find(a=>a.id===sample?.result?.assetId&&a.taskId===c.task.id&&a.type==='video');
    if(!job||sample?.state!=='succeeded'||!sample.result?.ok||sample.result.placeholder||!asset)throw Error('请先等待真实试片完成');
    const path=await checkedAssetPath(c.root,asset.filePath);c.check();
    return {plan,job,path,sampleAssetId:asset.id,sampleHash:fingerprint(path)};
  }
  async function saveEffect(c:Awaited<ReturnType<typeof context>>,planId:string,kind:string,body:unknown) {
    await addAsset({id:genId('effect'),taskId:c.task.id,profileId:c.profile,kind:'real',type:'text',title:kind==='effect-review'?'试片视觉对照（待用户验收）':'用户对照验收',body:JSON.stringify(body),tags:[kind,'video-effect:'+planId],createdAt:Math.max(Date.now(),...c.assets.filter(a=>a.tags?.includes('video-effect:'+planId)).map(a=>a.createdAt+1))});c.check();
  }
  secureHandle('guided-video:judge',(_e,taskId:string,planId:string,jobId:string,aspect:VideoEffectAspect,verdict:GuidedVideoJudgment['verdict'],note='')=>locked(taskId,async c=>{
    if(!VIDEO_EFFECT_ASPECTS.includes(aspect)||!['close','different','uncertain'].includes(verdict)||typeof note!=='string'||note.length>2000)throw Error('请逐项判断试片效果');
    const t=await trial(c,planId,jobId);
    const judgment:GuidedVideoJudgment={jobId,sampleAssetId:t.sampleAssetId,sampleHash:t.sampleHash,aspect,verdict,note};
    await saveEffect(c,planId,'effect-judgment',judgment);return judgment;
  }));
  secureHandle('guided-video:review',(_e,taskId:string,planId:string,jobId:string)=>trackGeneration(()=>locked(taskId,async c=>{
    const t=await trial(c,planId,jobId),key=getMiniMaxKey();if(!key)throw Error('请先配置视觉分析服务');
    const dir=join(c.root,genId('effect_review'));mkdirSync(dir,{recursive:true});
    progress.set(c.profile+':'+taskId,'正在对照参考与试片的可见差异；结果仍需要你判断');
    const sample=await sampleReaVideo(t.path,dir,t.sampleHash);c.check();
    const data=await effectComparisonSheet(t.plan.frames,sample.frames,dir);
    const items=parseVideoEffectComparison(await visionJson(key,data,videoEffectReviewPrompt(t.plan.outline.match!)));c.check();
    const fresh=await context(taskId); c.check();
    const current=await trial(fresh,planId,jobId);
    if(current.sampleAssetId!==t.sampleAssetId||current.sampleHash!==t.sampleHash||videoEffectHash(t.path)!==t.sampleHash)throw Error('试片已经改变，请重新对照');
    const review:GuidedVideoReview={jobId,sampleAssetId:t.sampleAssetId,sampleHash:t.sampleHash,items};
    await saveEffect(c,planId,'effect-review',review);return review;
  }))());
  secureHandle('guided-video:continue', (_e, taskId: string, planId: string, jobId: string, approved: boolean) => locked(taskId, async c => {
    await validPlan(c, planId);
    queue().reconcile(c.profile, c.assets);
    const job = queue().list(c.profile).find(j => j.id === jobId && j.taskId === taskId && j.pages.every(p => p.input.guidedPlanId === planId));
    if (!job || typeof approved !== 'boolean') throw Error('请重新载入当前试片');
    const sample = job.pages.find(p => p.index === job.sampleIndex);
    if (sample?.state === 'succeeded' && (!sample.result?.ok || sample.result.placeholder)) throw Error('试片不是有效的视频，不能继续');
    if (sample?.state === 'succeeded') {
      if(!approved&&!job.sampleApproved)throw Error('请先播放试片，并逐项确认效果');
      await assertAccepted(job,c);
    }
    const content = c.task.contentId ? await getContent(c.task.contentId) : null; c.check();
    if (content && !content.variants.some(v => v.id === job.variantId)) throw Error('任务内容已改变，请重新确认方案');
    return queue().resume(c.profile,jobId);
  }));
  async function assertAccepted(job:MediaJob,c?:Awaited<ReturnType<typeof context>>) {
    const planId=job.pages[0]?.input.guidedPlanId;
    if(typeof planId!=='string')return;
    c ??= await context(job.taskId);
    if(c.profile!==job.profileId)throw Error('工作空间已切换');
    await validPlan(c,planId);
    const sample=job.pages.find(p=>p.index===job.sampleIndex);
    if(sample?.state!=='succeeded')return;
    const jobId=job.id;
      const t=await trial(c,planId,jobId);
      const judgments=c.assets.filter(a=>a.tags?.includes('video-effect:'+planId)&&a.tags.includes('effect-judgment')).sort((a,b)=>b.createdAt-a.createdAt).map(a=>JSON.parse(a.body!) as GuidedVideoJudgment).filter(j=>j.jobId===jobId&&j.sampleAssetId===t.sampleAssetId&&j.sampleHash===t.sampleHash);
      if(VIDEO_EFFECT_ASPECTS.some(aspect=>judgments.find(j=>j.aspect===aspect)?.verdict!=='close'))throw Error('请先逐项对照画面、镜头和动作节奏；看不准或需修改时不能继续');
    c.check();
  }
  return assertAccepted;

}
