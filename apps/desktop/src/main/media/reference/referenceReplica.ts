import {getMiniMaxAccess as getMiniMaxKey} from '../providers/minimaxAccess';
import { app, nativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildGraphFromDirectorPlan, genId, parseReplicaOptions, parseReplicaOutline, reviseReplica, replicaShotIdentity, replicaShotPrompt, creativeIntentContext, type Asset, type DirectorPlan, type ReplicaPlan, type ReplicaDifference } from '@gravity/core';
import { emitToRenderer } from '../../events';
import { createCanvasRepo } from '../../production/canvas/canvasRepo';
import { startCanvasDagRun } from '../../production/canvas/canvasExecutor';
import { secureHandle } from '../../ipcSecurity';
import { getActiveProfileId, getPlanTask, listAssets, addAsset, saveContent } from '../../repo';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { assertSessionWork } from '../../sessionWork';
import { trackGeneration } from '../usage/generationActivity';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { readReplicaCutFrames } from './replicaCutFrames';
import { referenceVideoPreview } from './referenceVideoPreview';

import { analyzeReplicaVideo, reviewReplicaVideo, videoAnalysisAvailability } from './replicaAnalysis';
import { probeReplicaVideo, analysisReplicaMedia, generationReplicaMedia, renderReplicaShot, composeReplicaMedia, replicaHash } from './replicaMedia';
import type { MediaQueue, MediaJob } from '../usage/mediaQueue';

export interface ReplicaOutput { id:string; shotId:string; shotKey:string; planId:string; jobId?:string; filePath:string; hash:string; createdAt:number }
export interface ReplicaReview { model?:string; provider?:'qwen'|'gemini'; outputId:string; hash:string; items:ReplicaDifference[] }
export interface ReplicaState { plan?:ReplicaPlan; stale:boolean; outputs:ReplicaOutput[]; accepted:string[]; reviews:ReplicaReview[]; jobs:MediaJob[]; progress?:string; finished?:Asset }
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const parseBody=<T>(a:Asset):T|undefined=>{try{return JSON.parse(a.body??'null')??undefined;}catch{return undefined;}};
export function registerReferenceReplicaIpc(queue:()=>MediaQueue) {
  const locks=new Set<string>(),progress=new Map<string,string>();
  async function context(taskId:string) {
    assertSessionWork();const profile=getActiveProfileId();
    if(typeof taskId!=='string'||!taskId||taskId.length>200||!profile)throw Error('请选择当前工作空间的视频任务');
    const task=await getPlanTask(taskId);if(!task||task.format!=='video_script')throw Error('请选择视频任务');
    const issue=await draftTaskError(task);if(issue)throw Error(issue);
    const check=()=>{assertSessionWork();if(profile!==getActiveProfileId())throw Error('工作空间已切换，请回到原任务');};
    const assets=await listAssets();check();
    return {profile,task,assets,check,root:join(app.getPath('userData'),'assets',profile),key:profile+':'+taskId};
  }
  type Context=Awaited<ReturnType<typeof context>>;
  const latest=(c:Context)=>c.assets.filter(a=>a.taskId===c.task.id&&a.tags?.includes('replica-plan')).sort((a,b)=>b.createdAt-a.createdAt).map(a=>parseBody<ReplicaPlan>(a)).find(Boolean);
  async function source(c:Context,id:string) {
    const asset=c.assets.find(a=>a.id===id&&a.taskId===c.task.id&&a.type==='video'&&a.source==='reference'&&!a.deletedAt);
    if(!asset?.filePath)throw Error('请先导入这条任务的完整参考视频；截图不能用于声音和动作复刻');
    const path=await checkedAssetPath(c.root,asset.filePath);c.check();return {asset,path,hash:replicaHash(path)};
  }
  async function imageHashes(c:Context,ids:string[]) {
    const hashes:Record<string,string>={};
    for(const id of ids){const a=c.assets.find(a=>a.id===id&&a.type==='image'&&a.source!=='reference'&&!a.deletedAt);if(!a)throw Error('自己的参考图片已不可用');const path=await checkedAssetPath(c.root,a.filePath);hashes[id]=replicaHash(path);c.check();}
    return hashes;
  }
  async function valid(c:Context,id:string,allowImageChange=false) {
    const plan=latest(c);if(!plan||plan.id!==id||plan.topic!==c.task.topic)throw Error('制作单或任务已改变，请重新载入');
    parseReplicaOptions(plan.options);parseReplicaOutline(plan,plan.duration);
    if(!allowImageChange&&JSON.stringify(await imageHashes(c,plan.options.referenceImageIds))!==JSON.stringify(plan.referenceImageHashes??{}))throw Error('自己的参考图片已改变，请重新保存制作单');
    const ref=await source(c,plan.referenceId);if(ref.hash!==plan.sourceHash)throw Error('参考文件已改变，请重新拆解');
    return {plan,ref};
  }
  async function fresh(c:Context,planId?:string) {
    const now=await context(c.task.id);c.check();if(now.task.topic!==c.task.topic||planId&&latest(now)?.id!==planId)throw Error('任务或制作单已改变，请重新载入');return now;
  }
  async function locked<T>(taskId:string,action:(c:Context)=>Promise<T>):Promise<T> {
    const c=await context(taskId);if(locks.has(c.key))throw Error('这条任务正在处理，请稍候');locks.add(c.key);
    try{return await action(c);}finally{locks.delete(c.key);progress.delete(c.key);}
  }
  function stamp(c:Context){return Math.max(Date.now(),...c.assets.filter(a=>a.taskId===c.task.id).map(a=>a.createdAt+1));}
  async function saveRecord(c:Context,tag:string,title:string,value:unknown,id=genId('replica')) {
    await addAsset({id,taskId:c.task.id,profileId:c.profile,kind:'real',type:'text',title,body:JSON.stringify(value),tags:[tag],createdAt:stamp(c)});c.check();return id;
  }
  async function savePlan(c:Context,plan:ReplicaPlan){await saveRecord(c,'replica-plan',c.task.topic+' · 复刻制作单',plan,plan.id);return plan;}
  function outputFor(c:Context,plan:ReplicaPlan,shotId:string) {
    const shot=plan.shots.find(s=>s.id===shotId);if(!shot)throw Error('镜头不存在');
    const key=digest(replicaShotIdentity(plan,shot));
    const result=c.assets.filter(a=>a.taskId===c.task.id&&a.tags?.includes('replica-output')&&!a.deletedAt).sort((a,b)=>b.createdAt-a.createdAt).map(a=>parseBody<ReplicaOutput>(a)).find(o=>o?.shotKey===key&&o.shotId===shotId);
    return {shot,key,result};
  }
  function jobs(c:Context){return queue().list(c.profile).filter(j=>j.taskId===c.task.id&&j.scope==='replica');}
  async function checkedOutput(c:Context,plan:ReplicaPlan,shotId:string,outputId:string) {
    const {shot,key,result}=outputFor(c,plan,shotId);
    if(!result||result.id!==outputId)throw Error('成果已改变，请对照最新镜头');
    const path=await checkedAssetPath(c.root,result.filePath);if(replicaHash(path)!==result.hash)throw Error('镜头文件已改变，请重新制作');c.check();return {shot,key,result,path};
  }
  function accepted(c:Context,output:ReplicaOutput) {
    const latestJob=jobs(c).filter(j=>j.pages[0]?.input.replicaShotKey===output.shotKey&&j.state!=='cancelled').sort((a,b)=>b.createdAt-a.createdAt)[0];
    if(latestJob&&latestJob.id!==output.jobId)return false;
    return c.assets.filter(a=>a.taskId===c.task.id&&a.tags?.includes('replica-judgment')).sort((a,b)=>b.createdAt-a.createdAt).map(a=>parseBody<{outputId:string;hash:string;accepted:boolean}>(a)).find(r=>r?.outputId===output.id&&r.hash===output.hash)?.accepted===true;
  }
  secureHandle('replica:configuration',async()=>{assertSessionWork();return {...await videoAnalysisAvailability(),generationConfigured:!!getMiniMaxKey()};});
  secureHandle('replica:state',async(_e,taskId:string):Promise<ReplicaState>=>{
    const c=await context(taskId),plan=latest(c);queue().reconcile(c.profile,c.assets);
    if(!plan)return {stale:false,outputs:[],accepted:[],reviews:[],jobs:[],progress:progress.get(c.key)};
    let stale=plan.topic!==c.task.topic;try{if((await source(c,plan.referenceId)).hash!==plan.sourceHash)stale=true;}catch{stale=true;}
    const outputs=plan.shots.map(s=>outputFor(c,plan,s.id).result).filter((v):v is ReplicaOutput=>!!v);
    const reviews=c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('replica-review')).sort((a,b)=>b.createdAt-a.createdAt).map(a=>parseBody<ReplicaReview>(a)).filter((v):v is ReplicaReview=>!!v&&outputs.some(o=>o.id===v.outputId&&o.hash===v.hash));
    const finished=c.assets.filter(a=>a.taskId===taskId&&a.tags?.includes('replica-final:'+plan.id)&&!a.deletedAt).sort((a,b)=>b.createdAt-a.createdAt).find(a=>{const b=parseBody<{outputIds:string[]}>(a);return b?.outputIds.length===outputs.length&&plan.shots.length===outputs.length&&b.outputIds.every((id,i)=>id===outputs[i]?.id);});
    return {plan,stale,outputs,accepted:outputs.filter(o=>accepted(c,o)).map(o=>o.id),reviews,jobs:jobs(c).filter(j=>plan.shots.some(s=>digest(replicaShotIdentity(plan,s))===j.pages[0]?.input.replicaShotKey)),progress:progress.get(c.key),finished};
  });
  secureHandle('replica:plan',(_e,taskId:string,referenceId:string,rawOptions:unknown,manual=false)=>trackGeneration(()=>locked(taskId,async c=>{
    const options=parseReplicaOptions(rawOptions);if(typeof manual!=='boolean')throw Error('拆解参数无效');
    const ref=await source(c,referenceId),meta=await probeReplicaVideo(ref.path);c.check();
    if(meta.duration>120)throw Error('请先选择 2 分钟以内的参考视频');
    if(options.audio==='original'&&!meta.hasAudio)throw Error('原片没有音轨，请选择静音、重新配音或生成声音');
    const id=genId('replica'),dir=join(c.root,id);mkdirSync(dir,{recursive:true});
    let analysisModel:string|undefined;
    let outline;
    if(manual){
      const count=Math.ceil(meta.duration/6),slice=meta.duration/count;
      outline=parseReplicaOutline({summary:'手动制作单；画面和声音尚未经过模型分析。',continuity:'',shots:Array.from({length:count},(_,i)=>({id:`shot-${i+1}`,start:i*slice,end:Math.min(meta.duration,(i+1)*slice),title:`镜头 ${i+1}`,observed:{picture:'待用户播放核对',action:'',camera:'',speech:'',sound:meta.hasAudio?'存在音轨，尚未分析':'无音轨',uncertainty:'未进行音视频分析'},target:{picture:'保留参考中这一段的画面结构',action:'',camera:'',dialogue:'',sound:'',subtitle:''}}))},meta.duration);
    }else{
      progress.set(c.key,'正在准备完整画面与音轨');const path=await analysisReplicaMedia(ref.path,dir);c.check();
      progress.set(c.key,'正在分析声音、连续动作和镜头时间点');
      const analysis=await analyzeReplicaVideo({path,duration:meta.duration,hasAudio:meta.hasAudio,options,topic:c.task.topic,intent:creativeIntentContext(c.assets,c.profile,c.task.id)});outline=analysis.outline;analysisModel=analysis.model;c.check();
    }
    const now=await fresh(c);if((await source(now,referenceId)).hash!==ref.hash)throw Error('参考文件已改变，请重新拆解');
    const plan:ReplicaPlan={...outline,id,taskId,topic:c.task.topic,referenceId,sourceHash:ref.hash,duration:meta.duration,options,referenceImageHashes:await imageHashes(now,options.referenceImageIds),analysis:{kind:manual?'manual':'audio-video',...(manual?{}:{model:analysisModel,provider:'qwen' as const}),hasAudio:meta.hasAudio},createdAt:stamp(now)};
    return savePlan(now,plan);
  }))());
  secureHandle('replica:revise',(_e,taskId:string,planId:string,edit:unknown)=>locked(taskId,async c=>{
    const {plan}=await valid(c,planId,true);if(jobs(c).some(j=>['queued','running'].includes(j.state)||j.pages.some(p=>p.state==='running')))throw Error('请等当前镜头完成后再修改制作单');
    const changes=reviseReplica(plan,edit);if(changes.options.audio==='original'&&!plan.analysis.hasAudio)throw Error('原片没有音轨，请选择其他声音方式');
    return savePlan(c,{...plan,...changes,referenceImageHashes:await imageHashes(c,changes.options.referenceImageIds),id:genId('replica'),createdAt:stamp(c)});
  }));
  secureHandle('replica:generate',(_e,taskId:string,planId:string,shotId:string,redoFrom?:string)=>locked(taskId,async c=>{
    const {plan,ref}=await valid(c,planId),{shot,key,result}=outputFor(c,plan,shotId);
    if(plan.options.mode!=='rebuild')throw Error('保留原画面无需调用生成服务');
    if(!getMiniMaxKey())throw Error('视频服务暂不可用，请登录后重试');
    const matching=jobs(c).filter(j=>j.pages[0]?.input.replicaShotKey===key).sort((a,b)=>b.createdAt-a.createdAt);
    const existing=matching.find(j=>j.state!=='cancelled'&&j.pages[0]?.input.replicaRedoFrom===(redoFrom??''));if(existing)return existing;
    if(redoFrom&&(!result||result.id!==redoFrom))throw Error('请从最新成果发起单镜头重做');
    if(jobs(c).some(j=>['queued','running'].includes(j.state)||j.pages.some(p=>p.state==='running')))throw Error('请等当前镜头完成');
    const dir=join(c.root,genId('replica_clip')),clip=await generationReplicaMedia(ref.path,dir,shot);c.check();
    const images:import('../video/videoReferenceFrames').VideoReferenceFrame[]=[];
    for(const [i,id] of plan.options.referenceImageIds.entries()){
      const a=c.assets.find(a=>a.id===id&&a.type==='image'&&a.source!=='reference'&&!a.deletedAt);if(!a)throw Error('自己的参考图片已不可用');
      const path=await checkedAssetPath(c.root,a.filePath),image=nativeImage.createFromBuffer(readFileSync(path));if(image.isEmpty())throw Error('参考图片无法读取');
      const size=image.getSize();if(size.width<256||size.height<256||size.width/size.height<.4||size.width/size.height>2.5)throw Error('参考图片尺寸或比例不符合视频服务要求');
      const normalized=image.resize({width:Math.min(1600,size.width)}),output=join(dir,`own-${i}.png`);writeFileSync(output,normalized.toPNG());const d=normalized.getSize();images.push({path:output,sha256:replicaHash(output),width:d.width,height:d.height,time:i});
    }
    await valid(await fresh(c,planId),planId);
    return queue().start(c.profile,{taskId,variantId:'replica:'+key,kind:'video',scope:'replica',pages:[{index:0,input:{taskId,replicaPlanId:planId,replicaShotId:shotId,replicaShotKey:key,replicaRedoFrom:redoFrom??'',guidedReferencePath:clip.path,guidedReferenceHash:clip.sha256,...(images.length?{guidedReferenceImages:images}:{}),prompt:replicaShotPrompt(plan,shot),modelId:'MiniMax-H3-Lite',resolution:'480P',duration:Math.max(4,Math.ceil(shot.end-shot.start)),ratio:plan.options.aspect}}]});
  }));
  secureHandle('replica:resume',(_e,taskId:string,planId:string,jobId:string,confirmedNotSubmitted=false)=>locked(taskId,async c=>{
    const {plan}=await valid(c,planId);queue().reconcile(c.profile,c.assets);const job=jobs(c).find(j=>j.id===jobId);
    if(!job||!plan.shots.some(s=>digest(replicaShotIdentity(plan,s))===job.pages[0]?.input.replicaShotKey))throw Error('这个任务与当前制作单不一致');
    if(!getMiniMaxKey())throw Error('请先配置视频服务');
    if(job.pages[0]?.state==='succeeded')return job;
    if(!job.pages[0]?.input.videoProviderTaskId&&['interrupted','failed','paused'].includes(job.state)){
      if(confirmedNotSubmitted!==true)throw Error('上次提交未留下平台任务编号，请先在视频服务后台核对，避免重复计费；确认未提交后再选择重新生成');
      queue().cancel(c.profile,jobId);return queue().start(c.profile,{taskId,variantId:job.variantId,kind:'video',scope:'replica',pages:[{index:0,input:{...job.pages[0]!.input,replicaRetryOf:jobId}}]});
    }
    return queue().resume(c.profile,jobId);
  }));
  secureHandle('replica:render',(_e,taskId:string,planId:string,shotId:string)=>trackGeneration(()=>locked(taskId,async c=>{
    const {plan,ref}=await valid(c,planId),{shot,key,result}=outputFor(c,plan,shotId);
    let generated:string|undefined,job:MediaJob|undefined;
    if(plan.options.mode==='rebuild'){
      job=jobs(c).filter(j=>j.pages[0]?.input.replicaShotKey===key).sort((a,b)=>b.createdAt-a.createdAt)[0];const page=job?.pages[0];
      if(page?.state!=='succeeded'||!page.result?.ok||page.result.placeholder)throw Error('请先完成这个镜头的真实生成');
      const asset=c.assets.find(a=>a.id===page.result!.assetId&&a.taskId===taskId&&a.tags?.includes('media-job:'+job!.id));generated=await checkedAssetPath(c.root,asset?.filePath);
    }
    if(result&&result.jobId===job?.id){await checkedOutput(c,plan,shotId,result.id);return result;}
    const dir=join(c.root,'replica-renders',digest(key+':'+(job?.id??'original')));progress.set(c.key,'正在按镜头时长处理画面、字幕与声音');
    const path=await renderReplicaShot(ref.path,generated,shot,plan.options,dir,getMiniMaxKey());
    const now=await fresh(c,planId);await valid(now,planId);
    const output:ReplicaOutput={id:genId('replica_output'),shotId,shotKey:key,planId,jobId:job?.id,filePath:path,hash:replicaHash(path),createdAt:stamp(now)};
    await addAsset({id:output.id,taskId,profileId:c.profile,kind:plan.options.mode==='edit'?'real':'generated',type:'video',title:`${c.task.topic} · ${shot.title}`,filePath:path,body:JSON.stringify(output),tags:['replica-output'],createdAt:output.createdAt});c.check();return output;
  }))());
  secureHandle('replica:cutFrames', async (_e, taskId: string, planId: string) => {
    const c = await context(taskId);
    const {plan, ref} = await valid(c, planId, true);
    const frames = await readReplicaCutFrames(ref.path, plan.shots.slice(1).map(shot => shot.start), c.check);
    await fresh(c, planId);
    return frames;
  });
  secureHandle('replica:preview',async(_e,taskId:string,assetId:string)=>{
    const c=await context(taskId),asset=c.assets.find(a=>a.id===assetId&&a.taskId===taskId&&a.type==='video'&&!a.deletedAt);if(!asset)throw Error('视频不属于当前任务');
    return referenceVideoPreview(c.root,asset.filePath!,c.check);
  });
  secureHandle('replica:review',(_e,taskId:string,planId:string,shotId:string,outputId:string)=>trackGeneration(()=>locked(taskId,async c=>{
    const {plan,ref}=await valid(c,planId),output=await checkedOutput(c,plan,shotId,outputId);
    progress.set(c.key,'正在对照这个镜头的画面、动作与声音');const dir=join(c.root,genId('replica_review'));
    const original=await analysisReplicaMedia(ref.path,join(dir,'source'),output.shot.start,output.shot.end);c.check();
    const result=await analysisReplicaMedia(output.path,join(dir,'result'));c.check();
    const {items,model:reviewModel}=await reviewReplicaVideo(original,result,output.shot,plan.options);const now=await fresh(c,planId);await valid(now,planId);await checkedOutput(now,plan,shotId,outputId);
    const review:ReplicaReview={model:reviewModel,provider:'qwen',outputId,hash:output.result.hash,items};await saveRecord(now,'replica-review','镜头差异 · 待用户核对',review);return review;
  }))());
  secureHandle('replica:judge',(_e,taskId:string,planId:string,shotId:string,outputId:string,approve:boolean,note='')=>locked(taskId,async c=>{
    if(typeof approve!=='boolean'||typeof note!=='string'||note.length>1000)throw Error('验收记录无效');
    const {plan}=await valid(c,planId),out=await checkedOutput(c,plan,shotId,outputId);
    await saveRecord(c,'replica-judgment','镜头验收',{outputId,hash:out.result.hash,accepted:approve,note});
  }));
  async function saveFinalContent(c:Context,plan:ReplicaPlan,asset:Asset) {
    await saveContent({id:'replica_content_'+asset.id,taskId:c.task.id,channel:c.task.channel,format:'video_script',variants:[{id:'replica_variant_'+asset.id,title:c.task.topic,body:plan.shots.map(s=>s.target.dialogue||s.target.picture).join('\n\n'),hashtags:[]}],usedAssetIds:[asset.id],createdAt:asset.createdAt});c.check();
  }
  secureHandle('replica:compose',(_e,taskId:string,planId:string)=>trackGeneration(()=>locked(taskId,async c=>{
    const {plan}=await valid(c,planId);if(jobs(c).some(j=>['queued','running'].includes(j.state)||j.pages.some(p=>p.state==='running')))throw Error('请等当前镜头完成后再合成');const outputs:ReplicaOutput[]=[];
    for(const shot of plan.shots){const o=outputFor(c,plan,shot.id).result;if(!o||!accepted(c,o))throw Error('请先逐镜头播放核对并确认');await checkedOutput(c,plan,shot.id,o.id);outputs.push(o);}
    const fingerprint=digest(JSON.stringify(outputs.map(o=>[o.id,o.hash]))),tag='replica-compose:'+fingerprint;
    const previous=c.assets.find(a=>a.taskId===taskId&&a.tags?.includes(tag)&&!a.deletedAt);if(previous){await checkedAssetPath(c.root,previous.filePath);await saveFinalContent(c,plan,previous);return previous;}
    progress.set(c.key,'正在合成已确认的镜头，不会重新生成');
    const path=await composeReplicaMedia(outputs.map(o=>o.filePath),join(c.root,genId('replica_final')),plan.shots.map(s=>s.end-s.start));const meta=await probeReplicaVideo(path);if(Math.abs(meta.duration-plan.duration)>.2)throw Error('合成时长与制作单不一致，尚未保存为成片');
    const now=await fresh(c,planId);await valid(now,planId);for(const out of outputs){await checkedOutput(now,plan,out.shotId,out.id);if(!accepted(now,out))throw Error('镜头验收状态已改变');}
    const asset:Asset={id:genId('asset'),taskId,profileId:c.profile,kind:'generated',type:'video',title:c.task.topic+' · 参考复刻成片',filePath:path,body:JSON.stringify({planId,outputIds:outputs.map(o=>o.id)}),tags:['replica-final:'+planId,tag],createdAt:stamp(now)};
    await addAsset(asset);c.check();
    await saveFinalContent(c,plan,asset);return asset;
  }))());
  secureHandle('replica:handoff-canvas',(_e,taskId:string,planId:string,autoRun=true)=>locked(taskId,async c=>{
    const {plan}=await valid(c,planId,true);
    const subjectNote = plan.options.subject?.trim();
    const sceneNote = plan.options.scene?.trim();
    const continuityNote = plan.continuity?.trim();
    const directorPlan: DirectorPlan = {
      title: `${c.task.topic} · 拉片复刻画布`,
      characters: [{
        name: subjectNote ? `主体：${subjectNote.slice(0, 14)}` : '复刻主体设定',
        prompt: [
          '高质感影视画面风格',
          subjectNote ? `核心主体：${subjectNote}` : `参考原片核心主体，${plan.summary}`,
          continuityNote ? `跨镜头一致要求：${continuityNote}` : '',
        ].filter(Boolean).join('；'),
      }],
      scenes: [{
        name: sceneNote ? `场景：${sceneNote.slice(0, 14)}` : '复刻核心场景',
        prompt: [
          '电影级场景定场图',
          sceneNote ? `核心场景：${sceneNote}` : plan.shots[0]?.target.picture || plan.summary,
          continuityNote ? `统一光影色调：${continuityNote}` : '',
        ].filter(Boolean).join('；'),
      }],
      shots: plan.shots.slice(0, 8).map((shot, idx) => ({
        title: `镜 ${idx + 1} · ${shot.title || '镜头'}`,
        image_prompt: [
          shot.target.picture || shot.observed.picture,
          subjectNote ? `主体：${subjectNote}` : '',
          sceneNote ? `场景：${sceneNote}` : '',
          continuityNote,
        ].filter(Boolean).join('，'),
        video_prompt: [
          shot.target.action || shot.observed.action || shot.target.picture,
          shot.target.camera || shot.observed.camera,
          shot.target.sound || shot.observed.sound,
        ].filter(Boolean).join('，'),
        duration_seconds: Math.max(4, Math.min(10, Math.round(shot.end - shot.start) || 5)),
        dialogue: (shot.target.dialogue || shot.target.subtitle || '').trim() || null,
      })),
      source: 'llm',
    };

    const graph = buildGraphFromDirectorPlan(directorPlan, { x: 80, y: 110 }, {
      aspectRatio: plan.options.aspect || '9:16',
      continuityChain: false,
    });
    // 把每镜的字幕与配音音色同步写入对应节点，确保成片自动烧录字幕
    for (let i = 0; i < plan.shots.length && i < 8; i += 1) {
      const sub = plan.shots[i]?.target.subtitle?.trim();
      const vidNodes = graph.nodes.filter((n) => n.type === 'VideoGenNode');
      if (sub && vidNodes[i]) {
        vidNodes[i].data.params = { ...vidNodes[i].data.params, subtitle: sub };
      }
    }
    for (const aud of graph.nodes.filter((n) => n.type === 'AudioCard')) {
      aud.data.params = { ...aud.data.params, voice: plan.options.voice === 'male' ? 'male' : 'female' };
    }

    const created = await createCanvasRepo({
      name: `${c.task.topic} · 拉片复刻画布`,
      taskId,
      nodes: graph.nodes,
      edges: graph.edges,
    });
    c.check();
    if (autoRun) {
      await startCanvasDagRun(created.id);
    }
    emitToRenderer('canvas:open', { canvasId: created.id });
    return created.id;
  }));
}
