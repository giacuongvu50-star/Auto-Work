import {nameIndependentCreationFromIntent} from '../../repo';
import { productionCharacterImage } from '../planning/productionStudio';
import { app } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, copyFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { buildGraphFromDirectorPlan, parseProductionBrief, type Asset, type DirectorPlan, type ProductionWorkspace, type ProductionPrepareInput, type ProductionPreparationView, type ProductionJobView, type ProductionServices } from '@gravity/core';
import { emitToRenderer } from '../../events';
import { createCanvasRepo } from '../canvas/canvasRepo';
import { startCanvasDagRun } from '../canvas/canvasExecutor';
import { secureHandle } from '../../ipcSecurity';
import { runSessionWork, assertSessionWork } from '../../sessionWork';
import { getActiveProfileId, getPlanTask, listAssets, addAsset } from '../../repo';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { analysisReplicaMedia, probeReplicaVideo } from '../../media/reference/replicaMedia';
import { productionRequest } from './productionApi';
import { getApiToken } from '../../apiClient';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';
import {rewriteProductionSpeech} from '../planning/productionSpeechRewrite';
import { expandVideoIntent } from '../planning/videoIntentExpansion';

import { renderRedub, type RedubLine } from '../../media/voice/redub';

const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
export function registerProductionVideoIpc() {
  secureHandle('production-video:services',()=>runSessionWork(()=>productionRequest('services')));
  const locks=new Set<string>();
  async function context(taskId:string) {
    assertSessionWork();
    if(typeof taskId!=='string'||taskId.length>200)throw Error('请选择视频任务');
    const profile=getActiveProfileId(),token=getApiToken(),task=await getPlanTask(taskId);
    if(!profile||!token||!task||task.format!=='video_script')throw Error('请登录并选择当前工作空间的视频任务');
    const issue=await draftTaskError(task);if(issue)throw Error(issue);
    const check=()=>{assertSessionWork();if(profile!==getActiveProfileId()||token!==getApiToken())throw Error('工作空间已切换，请回到原任务');};
    check();return {profile,task,check,root:join(app.getPath('userData'),'assets',profile)};
  }
  const workspace=(taskId:string)=>productionRequest<ProductionWorkspace>('workspace?taskId='+encodeURIComponent(taskId));
  async function locked<T>(taskId:string,fn:(c:Awaited<ReturnType<typeof context>>)=>Promise<T>) {
    const c=await context(taskId),key=c.profile+':'+taskId;if(locks.has(key))throw Error('正在处理，请稍候再刷新');locks.add(key);
    try{return await fn(c);}finally{locks.delete(key);}
  }
  // Keep the run bound to the session, workspace and specific preparation that started it.
  const monitors=new Set<string>();
  function monitor(taskId:string,state:ProductionWorkspace,check:()=>void){
    const prep=state.preparation;
    if(!prep||prep.brief.workflow!=='studio'||prep.scope||prep.status==='failed'||monitors.has(prep.id))return;
    if(state.jobs.some(j=>j.kind==='final'&&j.version===prep.version&&j.delivered))return;
    monitors.add(prep.id);
    void (async()=>{
      let current=state;
      for(;;){
        check();
        const plan=current.preparation;
        if(plan?.id!==prep.id||['failed','interrupted'].includes(plan.status))return;
        if(plan.status==='ready'&&plan.version){
          const jobs=current.jobs.filter(j=>j.version===plan.version);
          const trial=jobs.find(j=>j.kind==='trial'),final=jobs.find(j=>j.kind==='final');
          const job=final??trial;
          if(!job)await productionRequest('jobs',{taskId,kind:'trial',preparationId:plan.id,version:plan.version,requestKey:'desktop-trial:'+plan.id});
          else if(['failed','uncertain','cancelled'].includes(job.status))return;
          else if(job.status==='succeeded'){
            if(!job.delivered)await receive(taskId,job.id);
            else if(final)return;
            else if(job.reviewStatus==='close')await productionRequest('jobs/'+job.id,{action:'approve',version:plan.version,acknowledgeReview:false});
            else if(!['pending','running'].includes(job.reviewStatus))return;
          }
        }
        await new Promise(resolve=>setTimeout(resolve,5000));check();
        current=await workspace(taskId);
      }
    })().catch(()=>{/* Reopening the same task resumes from durable job IDs. */}).finally(()=>monitors.delete(prep.id));
  }
  secureHandle('production-video:state',(_e,taskId:string)=>runSessionWork(async()=>{
    const c=await context(taskId),state=await workspace(taskId),assets=await listAssets();c.check();
    monitor(taskId,state,c.check);
    return {...state,assets:assets.filter(a=>a.taskId===taskId&&a.tags?.some(t=>t.startsWith('production-job:')||t.startsWith('voice-original:')))};
  }));
  secureHandle('production-video:redub',(_e,taskId:string,originalId:string,baseId:string,line:RedubLine)=>runSessionWork(()=>locked(taskId,async c=>{
    const assets=(await listAssets()).filter(a=>a.profileId===c.profile && a.taskId===taskId && a.type==='video');
    const original=assets.find(a=>a.id===originalId && a.tags.includes('production-final'));
    const base=assets.find(a=>a.id===baseId && (a===original || a.tags.includes('voice-original:'+originalId)));
    if(!original || !base)throw Error('请选择此任务已接收的成片');
    const source=await checkedAssetPath(c.root,base.filePath), reference=await checkedAssetPath(c.root,original.filePath);
    const media=await probeReplicaVideo(source);
    const id='voice_'+randomUUID(), dir=join(c.root,'voice',id);
    await mkdir(dir,{recursive:true});
    let asset:Asset;
    try {
      c.check();
      const filePath=await renderRedub(source,reference,dir,line,media.duration,media.hasAudio);
      const result=await probeReplicaVideo(filePath);
      if(!result.hasAudio || Math.abs(result.duration-media.duration)>.15)throw Error('重配成片未通过音轨或时长检查');
      c.check();
      asset={id,taskId,profileId:c.profile,type:'video',kind:'generated',source:'user',filePath,
        title:'配音候选 · '+line.text.slice(0,28),tags:['preview','voice-original:'+originalId],createdAt:Date.now()};
    } catch(error){await rm(dir,{recursive:true,force:true});throw error;}
    await addAsset(asset);return asset;
  })));
  secureHandle('production-video:adopt-voice',(_e,taskId:string,id:string)=>runSessionWork(()=>locked(taskId,async c=>{
    const assets=await listAssets();
    const take=assets.find(a=>a.profileId===c.profile&&a.taskId===taskId&&a.id===id&&a.tags.includes('preview')&&a.tags.some(t=>t.startsWith('voice-original:')));
    if(!take)throw Error('没有找到当前任务的配音候选');
    const previous=assets.find(a=>a.id==='adopted_'+take.id&&a.taskId===taskId&&a.profileId===c.profile);
    if(previous)return previous;
    const source=await checkedAssetPath(c.root,take.filePath);
    const path=join(dirname(source),'adopted.mp4');
    await copyFile(source,path);
    c.check();
    const adopted:Asset={...take,id:'adopted_'+take.id,title:take.title.replace('配音候选','已选配音'),filePath:path,
      tags:take.tags.filter(t=>t!=='preview'),createdAt:Date.now()};
    await addAsset(adopted);return adopted;
  })));
  secureHandle('production-video:expand-intent',(_e,taskId:string,intent:string,mode:'idea'|'reference')=>runSessionWork(()=>locked(taskId,async c=>{
    if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
    const result=await expandVideoIntent(currentProvider(),intent,mode);
    c.check();return result;
  })));
  secureHandle('production-video:rewrite-speech',(_e,taskId:string,input:Parameters<typeof rewriteProductionSpeech>[2])=>runSessionWork(()=>locked(taskId,async c=>{
    if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
    const state=await workspace(taskId);c.check();
    if(!state.preparation||state.preparation.status!=='ready')throw Error('方案已变化，请重新读取分镜');
    const result=await rewriteProductionSpeech(currentProvider(),state.preparation,input);c.check();return result;
  })));
  secureHandle('production-video:prepare',(_e,taskId:string,input:ProductionPrepareInput)=>runSessionWork(()=>locked(taskId,async c=>{
    if(!input||input.referenceId!==undefined&&(typeof input.referenceId!=='string'||input.referenceId.length>200)||typeof input.requestKey!=='string'||!/^[-\w:]{1,200}$/.test(input.requestKey))throw Error('制作请求无效');
    const brief=parseProductionBrief(input.brief),wan=brief.modelId==='wan3.0-video';
    await nameIndependentCreationFromIntent(taskId,brief.intent);c.check();
    if(wan&&brief.workflow!=='studio'&&!input.scope){const services=await productionRequest<ProductionServices>('services');c.check();if(!services.wan.available)throw Error(services.wan.reason||'Wan 服务暂不可用');}
    const identityId=brief.directing?.characters.find(ch=>ch.referenceAssetId)?.referenceAssetId;
    const identityImage=identityId?await productionCharacterImage(taskId,identityId):undefined;c.check();
    const previous=brief.workflow==='studio'?(await workspace(taskId)).preparation:null;c.check();
    const reuse=previous?.brief.workflow==='studio'&&previous.brief.intent===brief.intent&&previous.sourceNotes&&
      (previous.inspirationOnly
        ? (!!input.revisionOf && (input.revisionOf===previous.id || input.revisionOf===previous.revisionOf) && previous.referenceId===input.referenceId) ||
          (previous.scope==='screenplay' && input.scope==='storyboard' && !input.referenceId)
        : (previous.referenceId??undefined)===input.referenceId);
    const sources=reuse?{sourceNotes:previous.sourceNotes,referenceId:previous.referenceId,inspirationOnly:previous.inspirationOnly}:
      brief.workflow==='studio'?await (await import('../planning/productionSources')).productionSources(input.referenceId,c.check):undefined;
    c.check();
    const sourceId=sources?.referenceId??input.referenceId;
    const request={...(input.revisionOf?{revisionOf:input.revisionOf}:{}),...(brief.workflow==='studio'?{scope:input.scope??'storyboard'}:{}),...(sources?{sourceNotes:sources.sourceNotes,inspirationOnly:sources.inspirationOnly}:{}),taskId,requestKey:input.requestKey,brief,...(identityImage?{identityImage}:{}),...(!wan&&brief.modelId!=='MiniMax-H3-Lite'?{executor:'h3-auto' as const}:{})};
    if(!sourceId){
      if(brief.referenceRegion)throw Error('没有参考视频时不能指定视频选区，请重新选择创作方式');
      c.check();
      return productionRequest<ProductionPreparationView>('prepare',request);
    }
    const assets=await listAssets();c.check();
    const ref=assets.find(a=>a.id===sourceId&&a.taskId===taskId&&a.type==='video'&&a.source==='reference'&&!a.deletedAt);
    if(!ref)throw Error('找不到这条任务的参考视频，请重新选择或改为从想法开始');
    const source=await checkedAssetPath(c.root,ref?.filePath),meta=await probeReplicaVideo(source);c.check();
    if(meta.duration>120.15&&!sources?.inspirationOnly)throw Error('参考视频超过两分钟，请先选择短片段');
    const sourceHash=hash(await readFile(source)),directory=join(c.root,'production-reference',(meta.duration>120.15?'excerpt-120-':'normalized-v1-')+sourceHash);
    await mkdir(directory,{recursive:true});c.check();
    const normalized=join(directory,'analysis.mp4');
    try{await checkedAssetPath(c.root,normalized);}
    catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      const encoded=await analysisReplicaMedia(source,join(directory,randomUUID()),meta.duration>120.15?0:undefined,meta.duration>120.15?120:undefined);c.check();
      if(hash(await readFile(source))!==sourceHash)throw Error('参考文件已变化，请重新整理');
      await rename(encoded,normalized);
    }
    c.check();
    const bytes=await readFile(normalized);c.check();
    return productionRequest<ProductionPreparationView>('prepare',{...request,referenceId:sourceId,referenceVideo:'data:video/mp4;base64,'+bytes.toString('base64')});
  })));
  secureHandle('production-video:handoff',(_e,taskId:string,preparationId:string,version:string,_destination:'draft'|'canvas'='canvas')=>runSessionWork(()=>locked(taskId,async c=>{
    const plan=(await workspace(taskId)).preparation;c.check();
    if(!plan||plan.status!=='ready'||plan.id!==preparationId||!version||version!==plan.version||!plan.script||!plan.development?.screenplay)throw Error('定稿已变化，请重新核对');
    const style = plan.brief.style || '写实电影感';
    const artDirection = plan.development.artDirection?.trim() || '';
    const characters = (plan.brief.directing?.characters ?? []).slice(0, 3).map((ch) => ({
      name: ch.name || '角色设定',
      prompt: [
        `${style}风格角色定妆设定图`,
        `${ch.name}：${[ch.appearance, ch.wardrobe, ch.fixed].filter(Boolean).join('，') || c.task.topic}`,
        artDirection ? `美术基调：${artDirection.slice(0, 120)}` : '',
      ].filter(Boolean).join('；'),
    }));
    const scenes = (plan.brief.directing?.scenes ?? []).slice(0, 2).map((sc, i) => ({
      name: `场景 ${i + 1}`,
      prompt: [
        `${style}风格核心场景定场图`,
        [sc.setting, sc.props, sc.emotion].filter(Boolean).join('，'),
        artDirection ? `美术基调：${artDirection.slice(0, 120)}` : '',
      ].filter(Boolean).join('；'),
    }));
    const speechList =
      plan.brief.speechPolicy === 'confirmed'
        ? (plan.brief.confirmedSpeech ?? [])
        : (plan.script.speechDrafts ?? []);
    const directorPlan: DirectorPlan = {
      title: c.task.topic || '分镜创作画布',
      characters: characters.length
        ? characters
        : [{ name: '主角设定', prompt: `${style}风格角色定妆设定图，贴合剧本「${c.task.topic}」${artDirection ? `；美术基调：${artDirection.slice(0, 140)}` : ''}` }],
      scenes: scenes.length
        ? scenes
        : [{ name: '核心场景', prompt: `${style}风格核心场景定场图，${artDirection || plan.script.understanding || c.task.topic}` }],
      shots: plan.script.shots.map((shot, idx) => {
        const lines = speechList
          .filter((l) => l.shot === idx && l.text?.trim())
          .map((l) => `${l.speaker}：${l.text.trim()}`);
        const soundNote = [shot.sound?.ambience, shot.sound?.music].filter(Boolean).join('，');
        return {
          title: `镜 ${idx + 1} · ${shot.purpose.slice(0, 14) || '镜头'}`,
          image_prompt: `${style}风格，${shot.initialState}，${shot.framing}，电影级光影构图`,
          video_prompt: [
            shot.action,
            shot.movement,
            `结束状态：${shot.endState}`,
            soundNote ? `声音氛围：${soundNote}` : '',
          ].filter(Boolean).join('，'),
          duration_seconds: Math.max(4, Math.min(10, Math.round(shot.end - shot.start) || 5)),
          dialogue: lines.length > 0 ? lines.join(' / ') : null,
        };
      }),
      source: 'llm',
    };
    const hasContinuous = plan.script.shots.some((s, idx) => idx > 0 && s.transition?.kind === 'continuous');
    const graph = buildGraphFromDirectorPlan(directorPlan, { x: 80, y: 110 }, {
      aspectRatio: plan.brief.ratio || '9:16',
      videoModel: plan.brief.modelId || 'MiniMax-H3-Lite',
      continuityChain: hasContinuous,
    });
    const created = await createCanvasRepo({
      name: c.task.topic || '分镜创作画布',
      taskId,
      nodes: graph.nodes,
      edges: graph.edges,
    });
    c.check();
    // 剧本与分镜交付画布后立即自动启动 DAG 执行（设定图 -> 分镜图 -> 视频 -> 最终成片）
    await startCanvasDagRun(created.id);
    emitToRenderer('canvas:open', { canvasId: created.id });
    return created.id;
  })));
  secureHandle('production-video:start',(_e,taskId:string,preparationId:string,version:string)=>runSessionWork(()=>locked(taskId,async c=>{
    const state=await workspace(taskId);c.check();
    const wan=state.preparation?.brief.modelId==='wan3.0-video';
    const available=wan?(await productionRequest<ProductionServices>('services')).wan.available:state.enabled;c.check();
    if(!available||state.preparation?.id!==preparationId||state.preparation.version!==version||((wan||state.preparation.brief.modelId==='MiniMax-H3-Lite')?state.preparation.executor!==undefined:!['xiangong-h3','h3-auto'].includes(state.preparation.executor??'')))throw Error('方案已经变化，请刷新后再生成试片');
    return productionRequest<ProductionJobView>('jobs',{taskId,kind:'trial',preparationId,version,requestKey:'desktop-trial:'+preparationId});
  })));
  async function receive(taskId:string,id:string){return locked(taskId,async c=>{
    const state=await workspace(taskId);c.check();
    const job=state.jobs.find(j=>j.id===id),artifact=job?.artifact;
    if(!job||job.status!=='succeeded'||!artifact||artifact.mime!=='video/mp4'||!['trial','final'].includes(job.kind))throw Error('视频尚未完成');
    const bytes=await productionRequest<Buffer>('jobs/'+job.id+'?artifact=1',undefined,true);c.check();
    if(bytes.length!==artifact.bytes||hash(bytes)!==artifact.sha256)throw Error('视频校验未通过，请重新接收');
    const dir=join(c.root,'production',job.id);await mkdir(dir,{recursive:true});c.check();
    const filePath=join(dir,'video.mp4'),temporary=join(dir,'download.partial');
    await writeFile(temporary,bytes,{mode:0o600});await rename(temporary,filePath);
    const media=await probeReplicaVideo(filePath);c.check();
    if(artifact.duration&&Math.abs(media.duration-artifact.duration)>.5||artifact.audio===true&&!media.hasAudio)throw Error('视频时长或音轨校验未通过');
    const asset:Asset={id:'production_'+job.id,profileId:c.profile,taskId,kind:'generated',source:'user',type:'video',title:job.kind==='trial'?'视频试片':'完整片段',filePath,body:'已接收并校验视频。效果是否符合制作要求，仍需查看确认。',tags:['production-'+job.kind,'production-job:'+job.id,'sha256:'+artifact.sha256],createdAt:Date.now()};
    const existing=(await listAssets()).find(a=>a.id===asset.id);c.check();
    if(!existing)await addAsset(asset);c.check();
    await productionRequest('jobs/'+job.id,{action:'delivered',sha256:artifact.sha256});c.check();return existing??asset;
  });}
  secureHandle('production-video:receive',(_e,taskId:string,id:string)=>runSessionWork(()=>receive(taskId,id)));
  secureHandle('production-video:review',(_e,taskId:string,id:string,sha256:string)=>runSessionWork(()=>locked(taskId,async c=>{
    const state=await workspace(taskId);c.check();
    if(!state.jobs.some(j=>j.id===id&&j.artifact?.sha256===sha256))throw Error('请重新读取当前视频');
    return productionRequest('jobs/'+encodeURIComponent(id),{action:'review',sha256});
  })));
  secureHandle('production-video:approve',(_e,taskId:string,id:string,version:string,acknowledgeReview:boolean)=>runSessionWork(()=>locked(taskId,async c=>{
    const state=await workspace(taskId);c.check();const job=state.jobs.find(j=>j.id===id);
    if(!job||job.kind!=='trial'||job.version!==version||state.preparation?.version!==version||!job.delivered)throw Error('请先接收并核对当前版本的试片');
    return productionRequest<ProductionJobView>('jobs/'+job.id,{action:'approve',version,acknowledgeReview:acknowledgeReview===true});
  })));
  secureHandle('production-video:repair-shot',(_e,taskId:string,id:string,version:string,index:number,instruction:string,requestKey:string)=>runSessionWork(()=>locked(taskId,async c=>{
    const state=await workspace(taskId);c.check();const job=state.jobs.find(j=>j.id===id);
    if(!job||job.kind!=='final'||!['succeeded','failed'].includes(job.status)||job.version!==version||state.preparation?.version!==version)throw Error('请在当前方案的完整片段上选择需要重做的镜头');
    return productionRequest<ProductionJobView>('jobs/'+id,{action:'repair-shot',version,index,instruction,requestKey});
  })));
  secureHandle('production-video:resume',(_e,taskId:string,id:string)=>runSessionWork(()=>locked(taskId,async c=>{
    const state=await workspace(taskId);c.check();const job=state.jobs.find(j=>j.id===id);
    if(!job||!['failed','uncertain'].includes(job.status))throw Error('请刷新并核对任务状态');
    return productionRequest<ProductionJobView>('jobs/'+job.id,{action:'resume'});
  })));
}
