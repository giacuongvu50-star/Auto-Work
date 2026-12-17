import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { getPool } from '@/lib/db/client';
import {attachContinuityInputs,type ContinuityFrame} from '../planning/shotPromptInputs';
import {WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
import { seal, storageRoot, unseal } from '../config';
import { analysisMediaFile,continuityFrames,renderLocalCard } from './media';
import type { ProductionJob, ProductionPayload, MediaSpec, Artifact } from '../contracts';
import type { H3ShootingPlan,ProductionBrief, ProductionScript } from '@gravity/core';

export interface ShotCheckpoint { artifact:Artifact; taskIds:string[] }
export interface ShotRepair { index:number; instruction:string; sourceId:string }
export async function repairPlan(job:ProductionJob):Promise<ShotRepair|null> {
  const row=(await getPool().query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[job.id,'shot-repair'])).rows[0];
  return row?unseal(job.id+':shot-repair',row.response_encrypted):null;
}
export async function shotRecord(job:ProductionJob,index:number):Promise<ShotCheckpoint|null> {
  const row=(await getPool().query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[job.id,'shot:'+index])).rows[0];
  return row?unseal(job.id+':shot:'+index,row.response_encrypted):null;
}
async function verifiedBytes(job:ProductionJob,index:number,record:ShotCheckpoint) {
  if(record.artifact.filename!==`${job.id}-shot-${index}.mp4`)throw Error('SHOT_ARTIFACT_INVALID');
  const bytes=await readFile(path.join(storageRoot(),record.artifact.filename));
  if(bytes.length!==record.artifact.bytes||digestBytes(bytes)!==record.artifact.sha256)throw Error('SHOT_ARTIFACT_CHANGED');
  return bytes;
}
const digestBytes=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
/** Immutable checkpoint, also used for legacy results split without a model call. */
export async function saveShot(job:ProductionJob,index:number,bytes:Buffer,taskIds:string[]):Promise<ShotCheckpoint> {
  const payload=unseal<ProductionPayload>(job.id,job.payload_encrypted),script=payload.creativePacket.script as ProductionScript|undefined;
  if(!Number.isInteger(index)||index<0||index>=payload.shots.length||!bytes.length||bytes.length>96*1024*1024||(!taskIds.length&&!isLocalCard(payload,index))||taskIds.length>12||!taskIds.every(id=>typeof id==='string'&&/^[\w-]{1,200}$/.test(id)))throw Error('SHOT_INPUT_INVALID');
  const existing=await shotRecord(job,index);
  if(existing){if(existing.artifact.sha256!==digestBytes(bytes))throw Error('SHOT_CHECKPOINT_IMMUTABLE');await verifiedBytes(job,index,existing);return existing;}
  const root=storageRoot();await mkdir(root,{recursive:true,mode:0o700});
  const filename=`${job.id}-shot-${index}.mp4`,temporary=path.join(root,filename+'.'+randomUUID()+'.partial'),target=path.join(root,filename);
  await writeFile(temporary,bytes,{mode:0o600});
  try {
    const info=await continuityFrames(temporary),expected=script?script.shots[index].end-script.shots[index].start:Number(payload.shots[index].body.duration??(payload.shots[index].body.parameters as any)?.duration);
    if(!Number.isFinite(expected)||Math.abs(info.duration-expected)>.5||payload.creativePacket.requiresAudio===true&&!info.hasAudio)throw Error('SHOT_MEDIA_MISMATCH');
    const record:ShotCheckpoint={artifact:{filename,sha256:digestBytes(bytes),bytes:bytes.length,mime:'video/mp4',duration:info.duration,audio:info.hasAudio},taskIds};
    const db=await getPool().connect();
    try {
      await db.query('BEGIN');
      const alive=await db.query('SELECT id FROM public.production_jobs WHERE id=$1 FOR UPDATE',[job.id]);
      if(!alive.rowCount)throw Error('JOB_DELETED');
      const old=(await db.query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[job.id,'shot:'+index])).rows[0];
      if(old){const saved=unseal<ShotCheckpoint>(job.id+':shot:'+index,old.response_encrypted);if(saved.artifact.sha256!==record.artifact.sha256)throw Error('SHOT_CHECKPOINT_IMMUTABLE');await db.query('COMMIT');return saved;}
      await rename(temporary,target);
      await db.query("INSERT INTO public.production_operations(job_id,operation,status,response_encrypted) VALUES($1,$2,'completed',$3)",[job.id,'shot:'+index,seal(job.id+':shot:'+index,record)]);
      await db.query('COMMIT');return record;
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  }finally{await unlink(temporary).catch(()=>{});}
}
/** Checkpoints from parent jobs are copied, not referenced forever: deletion cannot break a newer result. */
export async function ensureShot(job:ProductionJob,index:number):Promise<ShotCheckpoint> {
  const saved=await shotRecord(job,index);if(saved){await verifiedBytes(job,index,saved);return saved;}
  const payload=unseal<ProductionPayload>(job.id,job.payload_encrypted),script=payload.creativePacket.script as ProductionScript;
  if(!script?.shots[index])throw Error('SHOT_NOT_AVAILABLE');
  if(job.status==='succeeded'&&job.result?.artifact){
    const artifact=job.result.artifact;
    if(artifact.filename!==job.id+'.mp4')throw Error('SHOT_ARTIFACT_INVALID');
    const source=path.join(storageRoot(),artifact.filename),bytes=await readFile(source);
    if(digestBytes(bytes)!==artifact.sha256||bytes.length!==artifact.bytes)throw Error('SHOT_ARTIFACT_CHANGED');
    if(job.kind==='trial'&&index===0)return saveShot(job,index,bytes,job.result.taskIds);
    const temp=path.join(storageRoot(),job.id+'-'+randomUUID()+'.mp4');
    const taskIndex=payload.shots.slice(0,index).filter((_,i)=>!isLocalCard(payload,i)).length;
    const taskIds=isLocalCard(payload,index)?[]:job.result.taskIds.slice(taskIndex,taskIndex+1);
    try {await continuityFrames(source,{target:temp,start:script.shots[index].start,end:script.shots[index].end});return await saveShot(job,index,await readFile(temp),taskIds.length||isLocalCard(payload,index)?taskIds:job.result.taskIds.slice(0,1));}finally{await unlink(temp).catch(()=>{});}
  }
  const repair=await repairPlan(job);
  if(job.kind==='final'&&job.parent_id&&((!repair&&index===0)||(repair&&index!==repair.index))){
    const parent=(await getPool().query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2',[job.parent_id,job.user_id])).rows[0];
    if(!parent||parent.payload_hash!==job.payload_hash)throw Error('SHOT_SOURCE_CHANGED');
    const record=await ensureShot(parent,index);
    return saveShot(job,index,await verifiedBytes(parent,index,record),record.taskIds);
  }
  if(isLocalCard(payload,index)){
    const opening=await ensureShot(job,0);
    const frame=await continuityFrames(path.join(storageRoot(),opening.artifact.filename));
    const shot=script.shots[index],plan=(payload.creativePacket.h3Plan as H3ShootingPlan)[index];
    if(!shot.screenCard||shot.screenCard.start!==shot.start||shot.screenCard.end!==shot.end)throw Error('INVALID_CARD');
    const bytes=await renderLocalCard({text:shot.screenCard.text,width:frame.width,height:frame.height,
      duration:shot.end-shot.start,audio:payload.creativePacket.requiresAudio===true,roomTone:plan.roomTone===true});
    return saveShot(job,index,bytes,[]);
  }
  throw Error('SHOT_NOT_AVAILABLE');
}
export async function shotBytes(job:ProductionJob,index:number){return verifiedBytes(job,index,await ensureShot(job,index));}
export async function verifyRequiredActions(job:ProductionJob,file:string,shots:{id:string;action:string;conditions:string[]}[]){
  if(!shots.length)return;
  const media=await analysisMediaFile(file,undefined,undefined,{editPreview:true});
  const {executeVideoAnalysis}=await import('@/lib/ai/executeVideoAnalysis');
  const response=await executeVideoAnalysis(new Request('http://internal/production-cut-review'),job.user_id!,{
    video:media.data,system:'按所给镜头及条件顺序审看实际声画。必须呈现的动作要看见起点、过程、结果；只有落幅、静帧、字幕或跳切到结果不能证明动作发生。每项给出实际时刻和证据，无法看清或听清写uncertain。只返回JSON {items:[{verdict:"pass|different|uncertain",evidence:"声画证据"}]}。',
    prompt:JSON.stringify(shots)});
  const raw=await response.json();
  let items;try{items=JSON.parse(String(raw.result).trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')).items;}catch{/* Missing evidence leaves the action unapproved. */}
  if(!response.ok||!Array.isArray(items)||items.length!==shots.reduce((n,s)=>n+s.conditions.length,0)||
    !items.every(item=>item?.verdict==='pass'&&typeof item.evidence==='string'&&item.evidence.trim()))throw Error('CUT_ACCEPTANCE_NOT_CONFIRMED');
}
export function isLocalCard(payload:ProductionPayload,index:number){
  return index>0&&payload.shots[index]?.body.model==='MiniMax-H3'&&
    (payload.creativePacket.h3Plan as H3ShootingPlan|undefined)?.[index]?.source==='local-card';
}
export async function shotExecutionPlan(job:ProductionJob,payload:ProductionPayload) {
  const repair=await repairPlan(job);
  const indices=payload.shots.map((_,i)=>i).filter(i=>job.kind==='trial'?i===0:true);
  return {indices,generateIndices:indices.filter(i=>!isLocalCard(payload,i)&&(repair?i===repair.index:job.kind!=='final'||i>0)),repair};
}
/** Freeze actual visual inputs before the provider submit claim. Retries reuse exactly these bytes. */
export async function continuitySpec(job:ProductionJob,index:number,spec:MediaSpec,payload:ProductionPayload):Promise<MediaSpec> {
  const op='shot-input:'+index;
  const previous=(await getPool().query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[job.id,op])).rows[0];
  if(previous)return unseal(job.id+':'+op,previous.response_encrypted);
  const wan=spec.path===WAN_CREATE_PATH&&spec.body.model==='wan3.0-video';
  if(!wan&&(spec.path!=='/v2/video_generation'||(spec.body.model!=='MiniMax-H3'&&spec.body.model!=='MiniMax-H3-Lite')))return spec;
  const script=payload.creativePacket.script as ProductionScript|undefined,repair=await repairPlan(job);
  if(!script)return spec;
  const frames:ContinuityFrame[]=[];
  async function addFrame(source:ProductionJob,shot:number,which:'first'|'last',purpose:ContinuityFrame['purpose']){
    const record=await ensureShot(source,shot);await verifiedBytes(source,shot,record);
    const extracted=await continuityFrames(path.join(storageRoot(),record.artifact.filename));
    frames.push({data:extracted[which],purpose});
  }
  const sourceShotId=script.shots[index].transition.referenceShotId;
  const boundaryIndex=sourceShotId?script.shots.findIndex(s=>s.id===sourceShotId):index-1;
  if(sourceShotId&&(boundaryIndex<0||boundaryIndex>=index))throw Error('INVALID_SHOT_REFERENCE');
  const continuous=index>0&&script.shots[index].transition.kind==='continuous';
  const matchAction=index>0 && script.shots[index].transition.matchAction===true;
  // The cut must pass even when the executor cannot take another reference image.
  for(const prior of new Set([index-1,boundaryIndex])){
    const shot=script.shots[prior];
    if(!shot?.cutAcceptance?.length)continue;
    const record=await ensureShot(job,prior);
    await verifyRequiredActions(job,path.join(storageRoot(),record.artifact.filename),[
      {id:shot.id,action:shot.action,conditions:shot.cutAcceptance}
    ]);
  }
  const nextContinuous=!!repair&&script.shots[index+1]?.transition.kind==='continuous';
  if(index>0){
    const media = (spec.body.input as {media?:{type:string}[]}|undefined)?.media ?? [];
    const pinned = wan && media.some(m=>m.type==='first_frame'||m.type==='last_frame');
    const freeImages = wan ? 2-media.filter(m=>m.type==='reference_image').length : 9;
    const stateRef = continuous ? 'previous-end' : (matchAction||sourceShotId) ? 'action-match' : undefined;
    // Reserve scarce image slots for the incoming action and the retained next shot.
    if(!pinned && freeImages>Number(!!stateRef)+Number(nextContinuous))await addFrame(job,0,'first','identity');
    if(!pinned && stateRef && freeImages>Number(nextContinuous)){
      await addFrame(job,boundaryIndex,'last',stateRef);
    }
  }
  if(repair){
    const source=(await getPool().query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2',[repair.sourceId,job.user_id])).rows[0];
    if(!source)throw Error('SHOT_SOURCE_CHANGED');
    if(index===0)await addFrame(source,0,'first','identity');
    if(nextContinuous)await addFrame(source,index+1,'first','next-start');
  }
  const brief=payload.creativePacket.brief as ProductionBrief|undefined;
  const result=attachContinuityInputs(spec,frames,brief?{brief,script,index,openingArtReference:payload.creativePacket.openingArtReference===true}:undefined,repair?.instruction);
  await getPool().query("INSERT INTO public.production_operations(job_id,operation,status,response_encrypted) VALUES($1,$2,'completed',$3) ON CONFLICT DO NOTHING",[job.id,op,seal(job.id+':'+op,result)]);
  const stored=(await getPool().query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[job.id,op])).rows[0];
  return unseal(job.id+':'+op,stored.response_encrypted);
}
