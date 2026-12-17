import {editScreenplay,screenplayRevisionPrefix} from './storyEditor';
import {developStage,supportsCreativeBrief,type DevelopmentStage} from './development';
import type {ProductionDevelopment} from '@gravity/core';
import {mediaInput} from '@/lib/ai/mediaInput';
import type { CloudH3Config } from '../providers/cloudH3Graph';
import {WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
import { randomUUID,createHash } from 'node:crypto';
import { h3TimingNote,h3ShootingPlan,type H3ShootingPlan,adaptProductionBoard, editorialBoard, editorialBrief, parseProductionBrief, parseProductionScript, parseReferenceEvidence, REFERENCE_OBSERVATION_VERSION, planProductionVideo, productionShotPrompt,
  type LLMProvider, type ProductionBrief, type ProductionScript, type ReferenceEvidence } from '@gravity/core';
import { getPool } from '@/lib/db/client';
import { digest, seal, unseal } from '../config';
import { parsePayload, type ProductionPayload } from '../contracts';
import { analysisMediaData, validateReferenceVideo } from '../delivery/media';

export interface CreativePacket {
  source: 'professional-workflow'; intent: string; scriptVersion: string; requiresAudio: boolean;
  brief: ProductionBrief; reference: ReferenceEvidence|null; referenceVideo: string|null; script: ProductionScript;
  referenceSource?:{sha256:string;region?:ProductionBrief['referenceRegion'];audioScope:'source-track'};
}
export interface Preparation {
  id:string; user_id:string; profile_id:string; task_id:string; request_key:string; input_hash:string;
  status:'reference'|'script'|'compiling'|'ready'|'failed'; packet_encrypted:string; version:string|null; error_code:string|null; updated_at:Date; created_at?:Date;
}
export interface PreparationPacket {
  h3Plan?:H3ShootingPlan; storyboard?:ProductionScript; creativeKey?:string; confirmedCreativeKey?:string; revisionOf?:string;
  scope?:'screenplay'|'storyboard';sourceNotes?:string; inspirationOnly?:boolean;
  development?:Partial<ProductionDevelopment>; developmentStage?:DevelopmentStage|'artImage';
  artImage?:string;
  lockedAfterOpening?:ProductionScript;
  failure?:string;
  planning?:{candidate:string;issue?:string;contractVersion?:string;stage?:'writing'|'checking'|'repairing'};
  executor?:'xiangong-h3'|'h3-auto'; executorConfig?:CloudH3Config; referenceId?:string;
  identityImage?:string;
  brief:ProductionBrief; referenceVideo:string|null; reference:ReferenceEvidence|null;
  script?:ProductionScript; payload?:ProductionPayload;
  referenceSource?:CreativePacket['referenceSource'];
}
export async function ownedPreparation(userId:string,id:string) {
  return (await getPool().query<Preparation>('SELECT * FROM public.production_preparations WHERE id=$1 AND user_id=$2',[id,userId])).rows[0];
}
export function preparationView(row:Preparation) {
  const packet=unseal<PreparationPacket>('prepare:'+row.id,row.packet_encrypted);
  const interrupted=!['ready','failed'].includes(row.status)&&Date.now()-new Date(row.updated_at).getTime()>15*60_000;
  // Only the authenticated owner sees these details. Neither source bytes nor model prompts are returned.
  return {id:row.id,status:interrupted?'interrupted':row.status,version:row.version,errorCode:row.error_code,
    startedAt:new Date(row.created_at??row.updated_at).getTime(),updatedAt:new Date(row.updated_at).getTime(),scope:packet.scope,revisionOf:packet.revisionOf,development:packet.development,hasArtReference:!!packet.artImage,sourceNotes:packet.sourceNotes,inspirationOnly:packet.inspirationOnly,stage:row.status==='script'?(packet.developmentStage??packet.planning?.stage??'writing'):row.status,canResume:row.status==='failed'&&!!(packet.storyboard||packet.planning?.candidate),
    brief:packet.brief,reference:packet.reference,h3Plan:packet.h3Plan,script:packet.script??packet.storyboard??null,executor:packet.executor,referenceId:packet.referenceId,failure:packet.failure};
}
export async function compileProductionPayload(packet:PreparationPacket,clip=analysisMediaData):Promise<ProductionPayload> {
  if(!packet.script)throw Error('SCRIPT_REQUIRED');
  const {brief,reference,script,referenceVideo}=packet;
  const modelId=brief.modelId??'MiniMax-H3-Lite';
  if(packet.executor && (modelId!=='MiniMax-H3'||!packet.h3Plan&&script.shots.some(s=>s.end-s.start<5)))throw Error('CLOUD_H3_FORMAT_UNSUPPORTED');
  const shots:ProductionPayload['shots']=[];
  for(const [index,shot] of script.shots.entries()){
    const identity=index===0?(packet.artImage??packet.identityImage):undefined;
    const prompt=productionShotPrompt(brief,script,index,[...(identity?[{type:'image' as const,index:1,purpose:packet.artImage?'art-direction' as const:'identity' as const}]:[]),...(shot.referenceWindow?[{type:'video' as const,index:1,purpose:'source' as const}]:[])]);
    const timing=packet.h3Plan?.[index];
    const content:Record<string,unknown>[]=[{type:'text',text:prompt+(timing?h3TimingNote(timing.requestSeconds,timing.keepSeconds):'')},...(identity?[{type:'image_url',role:'reference_image',image_url:{url:identity}}]:[])];
    if(shot.referenceWindow){
      if(!referenceVideo)throw Error('REFERENCE_REQUIRED');
      const media=await clip(referenceVideo,shot.referenceWindow);
      content.push({type:'video_url',role:'reference_video',video_url:{url:media.data}});
    }
    if(brief.modelId==='wan3.0-video'){
      shots.push({path:WAN_CREATE_PATH,body:{model:'wan3.0-video',input:{prompt,media:content.filter(c=>c.type==='video_url'||c.type==='image_url').map(c=>({type:c.type==='image_url'?'reference_image':'reference_video',url:((c.image_url??c.video_url) as {url:string}).url}))},parameters:{resolution:brief.resolution??'720P',ratio:brief.ratio,duration:shot.end-shot.start,audio:brief.audio==='native'}}});
      continue;
    }
    shots.push({path:'/v2/video_generation',body:{model:modelId,resolution:brief.resolution??(modelId==='MiniMax-H3-Lite'?'480P':'768P'),ratio:brief.ratio,duration:packet.h3Plan?.[index].requestSeconds||shot.end-shot.start,content}});
  }
  return parsePayload('trial',{creativePacket:{source:'professional-workflow',...(packet.h3Plan?{h3Plan:packet.h3Plan}:{}),...(packet.artImage?{openingArtReference:true}:{}),intent:brief.intent,scriptVersion:script.version,requiresAudio:brief.audio==='native',brief,reference,referenceVideo,script,...(packet.development?{development:packet.development}:{}),...(packet.executor?{videoExecutor:packet.executor,executorConfig:packet.executorConfig}:{}),...(packet.referenceSource?{referenceSource:packet.referenceSource}:{})},shots});
}

/** Commit an immutable input before calling any provider. Replays return checkpoints and never restart paid calls. */
export async function prepareProduction(input:{userId:string;profileId:string;taskId:string;requestKey:string;revisionOf?:string;brief:unknown;scope?:'screenplay'|'storyboard';sourceNotes?:string;inspirationOnly?:boolean;identityImage?:unknown;referenceVideo?:unknown;executor?:'xiangong-h3'|'h3-auto';executorConfig?:CloudH3Config;referenceId?:string},
  deps:{provider:LLMProvider;analyze:(media:{data:string;duration:number;hasAudio:boolean;sourceRegion?:ProductionBrief['referenceRegion']})=>Promise<string>;signal?:AbortSignal;
    renderArt?:(userId:string,brief:ProductionBrief,direction:string,identity?:string)=>Promise<string>;normalize?:typeof analysisMediaData;compile?:typeof compileProductionPayload;schedule?:(work:()=>Promise<void>)=>void}) {
  const brief=parseProductionBrief(input.brief),referenceVideo=input.referenceVideo==null?null:validateReferenceVideo(input.referenceVideo);
  if(input.scope&&brief.workflow!=='studio')throw Error('SCREENPLAY_WORKFLOW_REQUIRED');
  const identityImage=input.identityImage==null?undefined:((mediaInput('/v1/image_generation',{model:'image-01',prompt:'人物参考校验',aspect_ratio:brief.ratio,subject_reference:[{image_file:input.identityImage}]}).body.subject_reference as {image_file:string}[])[0].image_file);
  if(brief.referenceRegion&&!referenceVideo)throw Error('REFERENCE_REGION_WITHOUT_VIDEO');
  if(input.sourceNotes!==undefined&&(typeof input.sourceNotes!=='string'||input.sourceNotes.length>14000))throw Error('INVALID_SOURCE_NOTES');
  if(input.revisionOf!==undefined&&(typeof input.revisionOf!=='string'||!/^[-a-f0-9]{36}$/i.test(input.revisionOf)))throw Error('INVALID_REVISION_SOURCE');
  const sourceContext={...(input.revisionOf?{revisionOf:input.revisionOf}:{}),...(input.scope?{scope:input.scope}:{}),...(input.sourceNotes?{sourceNotes:input.sourceNotes}:{}),...(input.inspirationOnly?{inspirationOnly:true}:{})};
  const id=randomUUID(),packet:PreparationPacket={...sourceContext,brief,referenceVideo,reference:null,...(identityImage?{identityImage}:{}),...(input.executor?{executor:input.executor,executorConfig:input.executorConfig}:{}),...(input.referenceId?{referenceId:input.referenceId}:{})};
  if(referenceVideo)packet.referenceSource={sha256:createHash('sha256').update(Buffer.from(referenceVideo.slice(22),'base64')).digest('hex'),...(brief.referenceRegion?{region:brief.referenceRegion}:{}),audioScope:'source-track'};
  const creativeKey=(current:ProductionBrief)=>digest({brief:editorialBrief(current),sourceNotes:input.sourceNotes,inspirationOnly:input.inspirationOnly,identityImage,reference:packet.referenceSource,revisionOf:input.revisionOf});
  packet.creativeKey=creativeKey(brief);
  const hash=digest({...sourceContext,brief,referenceVideo,...(identityImage?{identityImage}:{}),taskId:input.taskId,profileId:input.profileId,...(input.executor?{executor:input.executor,executorConfig:input.executorConfig,referenceId:input.referenceId}:{})});
  const inserted=await getPool().query<Preparation>(`WITH guard AS (SELECT pg_advisory_xact_lock(hashtext($9)))
    INSERT INTO public.production_preparations(id,user_id,profile_id,task_id,request_key,input_hash,status,packet_encrypted)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8 FROM guard ON CONFLICT(user_id,request_key) DO NOTHING RETURNING *`,
    [id,input.userId,input.profileId,input.taskId,input.requestKey,hash,referenceVideo?'reference':'script',seal('prepare:'+id,packet),'production:'+input.userId]);
  if(!inserted.rowCount){
    const old=(await getPool().query<Preparation>('SELECT * FROM public.production_preparations WHERE user_id=$1 AND request_key=$2',[input.userId,input.requestKey])).rows[0];
    if(!old||old.input_hash!==hash)throw Error('IDEMPOTENCY_CONFLICT');
    return old;
  }
  const checkpoint=async(status:Preparation['status'],version:string|null=null,error:string|null=null)=>{
    const row=(await getPool().query<Preparation>('UPDATE public.production_preparations SET status=$2,packet_encrypted=$3,version=$4,error_code=$5,updated_at=now() WHERE id=$1 RETURNING *',
      [id,status,seal('prepare:'+id,packet),version,error])).rows[0];
    if(!row)throw Error('PREPARATION_REMOVED');return row;
  };
  const work=async()=>{
  let stage='REFERENCE_INCOMPLETE',initialCandidate:string|undefined,initialIssue:string|undefined;
  try {
    deps.signal?.throwIfAborted();
    const previous=await getPool().query<Preparation>('SELECT * FROM public.production_preparations WHERE user_id=$1 AND profile_id=$2 AND task_id=$3 AND id<>$4 ORDER BY created_at DESC LIMIT 3',[input.userId,input.profileId,input.taskId,id]);
    for(const old of previous.rows){
      if(old.status!=='failed'||old.input_hash!==hash)continue;
      const saved=unseal<PreparationPacket>('prepare:'+old.id,old.packet_encrypted);
      const candidate=saved.planning?.candidate;
      try{const parsed=JSON.parse(candidate?.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')??'');if(parsed&&Array.isArray(parsed.shots)){initialCandidate=candidate;initialIssue=saved.planning?.contractVersion==='speech-review-preview-2'?saved.planning.issue:undefined;break;}}catch{/* Older versions may have saved a truncated draft. Try the prior complete one. */}
    }
    if(referenceVideo){
      const cached=previous.rows.map(row=>unseal<PreparationPacket>('prepare:'+row.id,row.packet_encrypted)).find(p=>p.reference?.observationVersion===REFERENCE_OBSERVATION_VERSION&&p.referenceVideo&&p.referenceSource?.sha256===packet.referenceSource?.sha256&&JSON.stringify(p.referenceSource?.region)===JSON.stringify(packet.referenceSource?.region));
      if(cached){packet.reference=cached.reference;packet.referenceVideo=cached.referenceVideo;}
      else {
        const media=await (deps.normalize??analysisMediaData)(referenceVideo,undefined,brief.referenceRegion);
        packet.referenceVideo=media.data;
        packet.reference=parseReferenceEvidence(await deps.analyze({...media,...(brief.referenceRegion?{sourceRegion:brief.referenceRegion}:{})}),media.duration,media.hasAudio,brief.referenceRegion);
      }
      if(packet.inspirationOnly&&packet.reference&&!await supportsCreativeBrief(deps.provider,brief.intent,packet.reference,deps.signal)){
        packet.reference=null;
        packet.referenceVideo=null;
        delete packet.referenceSource;
        delete packet.referenceId;
        packet.inspirationOnly=false;
        packet.sourceNotes=(packet.sourceNotes??'').split('\n参考作品：')[0]+'\n候选原片与本次创意缺少直接联系，本次采用原创。';
      }
      await checkpoint('script');
    }
    const matching=previous.rows.flatMap(row=>{
      const old=unseal<PreparationPacket>('prepare:'+row.id,row.packet_encrypted);
      if(old.referenceSource?.sha256!==packet.referenceSource?.sha256||old.inspirationOnly!==packet.inspirationOnly)return [];
      if(old.creativeKey===packet.creativeKey||old.confirmedCreativeKey===packet.creativeKey)return [old];
      // A pre-upgrade, reviewed script can be the master when its creative inputs match exactly.
      if(old.creativeKey||row.status!=='ready'||!old.script||old.identityImage!==identityImage||
        old.sourceNotes!==packet.sourceNotes||old.revisionOf!==input.revisionOf||
        digest(editorialBrief(old.brief))!==digest(editorialBrief(brief)))return [];
      return [{...old,storyboard:editorialBoard(old.script)}];
    });
    const sameCreative=matching.find(old=>old.storyboard)??matching.find(old=>old.development);
    let lockedAfterOpening:ProductionScript|undefined;
    if(brief.workflow==='studio'){
      const latest=previous.rows[0];
      const retry=latest?.input_hash===hash&&latest.status==='failed'?latest:undefined;
      if(input.revisionOf && latest?.id!==input.revisionOf && !retry)throw Error('制作版本已变化，请刷新后重试');
      let parentRow=latest;
      if(input.revisionOf && retry){
        parentRow=(await getPool().query<Preparation>(
          'SELECT * FROM public.production_preparations WHERE id=$1 AND user_id=$2 AND profile_id=$3 AND task_id=$4',
          [input.revisionOf,input.userId,input.profileId,input.taskId])).rows[0];
        if(!parentRow)throw Error('找不到本次修改的原版本');
      }
      const parent=parentRow&&unseal<PreparationPacket>('prepare:'+parentRow.id,parentRow.packet_encrypted);
      const revision=brief.revisions.at(-1);
      if(parent&&revision?.startsWith('针对上一版试片修改：')){
        brief.confirmedSpeech=brief.confirmedSpeech.map((line,index)=>{
          const saved=parent.brief.confirmedSpeech[index];
          return !line.delivery&&saved?.delivery&&line.text===saved.text&&line.speaker===saved.speaker&&
            line.shot===saved.shot&&line.kind===saved.kind&&line.listener===saved.listener?{...line,delivery:saved.delivery}:line;
        });
      }
      const cached=retry?unseal<PreparationPacket>('prepare:'+retry.id,retry.packet_encrypted):
        sameCreative??previous.rows.map(row=>unseal<PreparationPacket>('prepare:'+row.id,row.packet_encrypted)).find(old=>
          old.development&&digest(old.brief)===digest(brief)&&old.referenceSource?.sha256===packet.referenceSource?.sha256&&
          old.sourceNotes===packet.sourceNotes&&old.identityImage===identityImage&&old.inspirationOnly===packet.inspirationOnly);
      if(cached?.lockedAfterOpening)lockedAfterOpening=cached.lockedAfterOpening;
      if(!cached && parent?.script && parent.development?.screenplay && revision?.startsWith('针对上一版试片修改：') &&
        digest({...brief,revisions:brief.revisions.slice(0,-1)})===digest(parent.brief) &&
        parent.identityImage===identityImage && parent.referenceSource?.sha256===packet.referenceSource?.sha256 &&
        parent.sourceNotes===packet.sourceNotes && parent.inspirationOnly===packet.inspirationOnly){
        packet.development={concept:parent.development.concept,screenplay:parent.development.screenplay};
        lockedAfterOpening=parent.script;
        initialCandidate=JSON.stringify(parent.script);
        initialIssue=revision+' 保持镜号、各镜时段及后续镜头原样。';
      }else if(!cached?.development?.screenplay && input.revisionOf && parent?.development?.screenplay && revision?.startsWith(screenplayRevisionPrefix) &&
        digest({...brief,revisions:brief.revisions.slice(0,-1)})===digest(parent.brief) &&
        parent.identityImage===identityImage && parent.referenceSource?.sha256===packet.referenceSource?.sha256 &&
        parent.sourceNotes===packet.sourceNotes && parent.inspirationOnly===packet.inspirationOnly){
        stage='DEVELOPMENT_INCOMPLETE';
        packet.developmentStage='screenplay';
        await checkpoint('script');
        const screenplay=await editScreenplay(deps.provider,brief,parent.development.screenplay,packet.sourceNotes??'',revision,deps.signal);
        packet.development={concept:parent.development.concept,screenplay};
      }else{
        if(input.revisionOf&&!cached?.development?.screenplay&&!lockedAfterOpening)throw Error('局部修改与当前版本不匹配，请刷新试片或选择调整整片方案');
        packet.development={...cached?.development};
      }
      if(lockedAfterOpening)packet.lockedAfterOpening=lockedAfterOpening;
      for(const part of ['concept','screenplay','artDirection'] as const){
        if(part==='artDirection'&&packet.scope==='screenplay'){
          packet.developmentStage=undefined;
          return checkpoint('ready');
        }
        if(part==='artDirection'&&packet.scope==='storyboard')break;
        if(packet.development[part])continue;
        if(part==='concept' && brief.scriptType==='story' && brief.directing?.synopsis.trim()){
          packet.development.concept=brief.directing.synopsis;
          continue;
        }
        packet.developmentStage=part;stage='DEVELOPMENT_INCOMPLETE';await checkpoint('script');
        packet.development[part]=await developStage(part,deps.provider,brief,packet.reference,packet.sourceNotes??'',packet.development,deps.signal);
      }
      // Older clients can resubmit the lines without the acting directions.
      if(packet.development.screenplay){
        const screenplay=packet.development.screenplay;
        brief.confirmedSpeech=brief.confirmedSpeech.map(line=>{
          if(line.delivery)return line;
          const matches=[...screenplay.matchAll(/“([^”]+)”[^\n]*\n\s*〔([^〕]+)〕/g)].filter(m=>m[1]===line.text);
          if(matches.length!==1)return line;
          return {...line,delivery:matches[0][2].slice(0,240)};
        });
      }
      if(packet.scope!=='storyboard'){
        packet.developmentStage='artImage';stage='ART_REFERENCE_INCOMPLETE';await checkpoint('script');
        if(!deps.renderArt)throw Error('美术参考图服务不可用');
        packet.artImage=cached?.artImage??await deps.renderArt(input.userId,brief,packet.development.artDirection!,packet.identityImage);
        packet.developmentStage=undefined;await checkpoint('script');
      }
      packet.developmentStage=undefined;
    }
    if(lockedAfterOpening&&!initialCandidate){initialCandidate=JSON.stringify(lockedAfterOpening);initialIssue=brief.revisions.at(-1);}
    // Revalidate the legacy one-line-per-shot error against the current contract.
    if(initialCandidate&&initialIssue==='台词与声音要求冲突'){
      try{parseProductionScript(initialCandidate,brief,packet.reference);initialIssue=undefined;}catch(error){initialIssue=error instanceof Error?error.message:initialIssue;}
    }
    stage='SCRIPT_NOT_ALIGNED';deps.signal?.throwIfAborted();
    const reference=packet.inspirationOnly?null:packet.reference;
    const development=packet.development as ProductionDevelopment|undefined;
    if(initialCandidate){
      try{initialCandidate=JSON.stringify(editorialBoard(JSON.parse(initialCandidate)));}catch{/* The planner handles malformed drafts. */}
    }
    const storyboardWriter=deps.provider;
    packet.storyboard=sameCreative?.storyboard??await planProductionVideo(storyboardWriter,editorialBrief(brief),reference,deps.signal,4,{editorialOnly:true,development,lockedAfterOpening:lockedAfterOpening&&editorialBoard(lockedAfterOpening),initialCandidate,initialIssue,planningEffort:'off',checkpoint:async draft=>{packet.planning={...draft,contractVersion:'speech-review-preview-2'};await checkpoint('script');}});
    if(packet.scope==='storyboard'){
      packet.script=packet.storyboard;
      return checkpoint('ready',digest({screenplay:packet.development?.screenplay,script:packet.storyboard,brief:editorialBrief(brief)}));
    }
    await checkpoint('compiling');
    stage='MODEL_ADAPTATION_INCOMPLETE';
    const boardForExecution=brief.confirmedSpeech.length&&packet.storyboard.speechDrafts?.length
      ?{...packet.storyboard,speechDrafts:[]}:packet.storyboard;
    if(brief.modelId==='MiniMax-H3'){
      packet.h3Plan=h3ShootingPlan(brief,boardForExecution,packet.executor?5:4);
      await checkpoint('compiling');
    }
    packet.script=await adaptProductionBoard(storyboardWriter,brief,boardForExecution,reference,development,deps.signal,lockedAfterOpening,packet.h3Plan);
    if(brief.workflow==='studio'&&brief.speechPolicy!=='none'&&packet.script.speechDrafts?.length){
      // The automatic run uses the script's reviewed speech. Human final review remains separate.
      packet.brief={...brief,confirmedSpeech:packet.script.speechDrafts};
      packet.script={...packet.script,speechDrafts:[],shots:packet.script.shots.map(s=>s.render?{...s,render:{...s.render,speechLanguage:s.render.speechLanguage||'original language'}}:s)};
    }
    packet.confirmedCreativeKey=creativeKey(packet.brief);
    await checkpoint('compiling');stage='REFERENCE_CLIP_INCOMPLETE';
    deps.signal?.throwIfAborted();packet.payload=await (deps.compile??compileProductionPayload)(packet);
    return await checkpoint('ready',digest(packet.payload));
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(stage==='MODEL_ADAPTATION_INCOMPLETE')packet.failure='通用分镜已保存。'+message.slice(0,1800);
    else if(message.startsWith('局部修改')||message.startsWith('试片版本')||/^(?:制作版本|找不到本次修改|剧本修订|静音剧本|修订后的剧本|创意未通过选稿|宣传剧本未通过选稿复核)/.test(message))packet.failure=message.slice(0,300);
    else if(stage==='DEVELOPMENT_INCOMPLETE'||stage==='ART_REFERENCE_INCOMPLETE')packet.failure=stage==='ART_REFERENCE_INCOMPLETE'?'美术参考图尚未完成，请检查图片服务后继续。':'创意、剧本或美术设计尚未完成，请继续制作。';
    else if(stage==='SCRIPT_NOT_ALIGNED'&&/^专业脚本|^脚本核对|^本次生成/.test(message))packet.failure=message.slice(0,2400);
    else if(error instanceof Error&&['ProxyUnavailableError','AbortError','TimeoutError'].includes(error.name))packet.failure='文字模型响应超时或中断，脚本尚未完成；未提交视频生成。可以稍后重新整理。';
    if(packet.planning?.issue&&!packet.failure?.includes(packet.planning.issue))packet.failure=(packet.failure??'分镜尚未通过核对。')+' 待修订：'+packet.planning.issue.slice(0,1800);
    return checkpoint('failed',null,stage);
  }
  };
  if(deps.schedule){deps.schedule(async()=>{await work();});return inserted.rows[0];}
  return work();
}
export function preparedPayload(row:Preparation,version:unknown) {
  if(row.status!=='ready'||typeof version!=='string'||version!==row.version)throw Error('PREPARATION_NOT_READY');
  const packet=unseal<PreparationPacket>('prepare:'+row.id,row.packet_encrypted);
  if(!packet.payload||digest(packet.payload)!==version)throw Error('PREPARATION_CHANGED');
  if(packet.script?.speechDrafts?.length)throw Error('请先确认或删除分镜中的台词草稿');
  return packet.payload;
}
export async function currentPreparedPayload(row:Preparation,version:unknown) {
  const newer=await getPool().query(`SELECT 1 FROM public.production_preparations WHERE user_id=$1 AND profile_id=$2 AND task_id=$3
    AND created_at>(SELECT created_at FROM public.production_preparations WHERE id=$4) LIMIT 1`,[row.user_id,row.profile_id,row.task_id,row.id]);
  if(newer.rowCount)throw Error('PREPARATION_SUPERSEDED');
  return preparedPayload(row,version);
}
