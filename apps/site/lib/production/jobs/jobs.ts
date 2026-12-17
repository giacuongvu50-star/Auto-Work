import {WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
import { isLocalCard,ensureShot, repairPlan, shotRecord } from '../delivery/shots';
import { blockingActionReview } from '@gravity/core';
import { ownerReview } from '../review/review';
import { randomUUID } from 'node:crypto';
import { registerH3Routing, inheritH3Routing } from '../providers/h3Routing';
import { getPool } from '@/lib/db/client';
import { completeVideoUnit, reserveVideoUnit } from '@/lib/ai/videoUsage';
import {productionVideoUnit} from './billing';
import { comfyUrl, digest, seal, unseal, WORKFLOW_VERSION } from '../config';
import type { ProductionJob, ProductionPayload } from '../contracts';

export async function ownedJob(userId: string, id: string) {
  return (await getPool().query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2', [id, userId])).rows[0];
}
export async function createDiagnostic() {
  comfyUrl();
  const c=await getPool().connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT pg_advisory_xact_lock(hashtext('gravity-comfy-diagnostic'))");
    const active=(await c.query<{id:string}>("SELECT id FROM public.production_jobs WHERE kind='diagnostic' AND status IN ('queued','submitting','running','collecting') AND created_at>now()-interval '5 minutes' ORDER BY created_at DESC LIMIT 1")).rows[0];
    if(active){ await c.query('COMMIT'); return active.id; }
    const id=randomUUID();
    await c.query(`INSERT INTO public.production_jobs(id,kind,request_key,payload_encrypted,payload_hash,round_id,prompt_id,workflow_version)
      VALUES($1,'diagnostic',$1,$2,$3,$1,$4,$5)`,[id,seal(id,{}),digest({}),randomUUID(),WORKFLOW_VERSION]);
    await c.query('COMMIT');return id;
  } catch(e){await c.query('ROLLBACK');throw e;} finally{c.release();}
}
export async function createMediaJob(input: { userId: string; profileId: string; taskId: string; requestKey: string; kind: 'image' | 'trial'; payload: ProductionPayload; previousTrialId?: string; preparationId?:string }) {
  if(input.kind==='trial'&&(input.payload.creativePacket.script as {speechDrafts?:unknown[]}|undefined)?.speechDrafts?.length)throw Error('请先确认或删除分镜中的台词草稿');
  comfyUrl();
  const c = await getPool().connect();
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['production:' + input.userId]);
    const hash = digest(input.payload);
    const old = (await c.query<ProductionJob>('SELECT * FROM public.production_jobs WHERE user_id=$1 AND request_key=$2', [input.userId, input.requestKey])).rows[0];
    if (old) {
      if (old.payload_hash !== hash || old.task_id !== input.taskId || old.profile_id !== input.profileId || old.kind !== input.kind) throw new Error('IDEMPOTENCY_CONFLICT');
      await c.query('COMMIT'); return old;
    }
    if(input.preparationId){
      const prepared=await c.query(`SELECT 1 FROM public.production_preparations p WHERE p.id=$1 AND p.user_id=$2 AND p.profile_id=$3 AND p.task_id=$4 AND p.status='ready' AND p.version=$5
        AND NOT EXISTS(SELECT 1 FROM public.production_preparations n WHERE n.user_id=p.user_id AND n.profile_id=p.profile_id AND n.task_id=p.task_id AND n.created_at>p.created_at)`,
        [input.preparationId,input.userId,input.profileId,input.taskId,hash]);
      if(!prepared.rowCount)throw Error('PREPARATION_SUPERSEDED');
    }
    const active = await c.query("SELECT 1 FROM public.production_jobs WHERE user_id=$1 AND status IN ('queued','submitting','running','collecting','uncertain') LIMIT 8", [input.userId]);
    if (active.rows.length >= 8) throw new Error('PRODUCTION_QUEUE_FULL');
    const id = randomUUID(); let round: string = id;
    if (input.previousTrialId) {
      const previous = (await c.query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2 FOR UPDATE', [input.previousTrialId, input.userId])).rows[0];
      if (!previous || previous.kind !== 'trial' || previous.profile_id !== input.profileId || previous.task_id !== input.taskId || previous.approved_at || !['succeeded','failed'].includes(previous.status)) throw new Error('TRIAL_REVISION_CONFLICT');
      const newer = await c.query('SELECT 1 FROM public.production_jobs WHERE round_id=$1 AND created_at>(SELECT created_at FROM public.production_jobs WHERE id=$2) LIMIT 1', [previous.round_id, previous.id]);
      if (newer.rowCount) throw new Error('TRIAL_REVISION_CONFLICT');
      round = previous.round_id;
    }
    const row = (await c.query<ProductionJob>(`INSERT INTO public.production_jobs(id,user_id,profile_id,task_id,kind,request_key,payload_encrypted,payload_hash,round_id,prompt_id,workflow_version)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [id,input.userId,input.profileId,input.taskId,input.kind,input.requestKey,seal(id,input.payload),hash,round,randomUUID(),WORKFLOW_VERSION])).rows[0];
    if(input.kind==='trial')await registerH3Routing(c,id,input.payload);
    if(input.kind==='trial'&&input.payload.creativePacket.source==='professional-workflow'){
      await c.query("UPDATE public.production_jobs SET review_status='pending' WHERE id=$1",[id]);row.review_status='pending';
    }
    await c.query('COMMIT'); return row;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
/** Approval is a user-only operation bound to the exact delivered snapshot. No supplied final payload is accepted. */
export async function approveTrial(userId: string, id: string, version: string, acknowledgeReview=false) {
  const c = await getPool().connect();
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['production:' + userId]);
    const trial = (await c.query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2 FOR UPDATE', [id,userId])).rows[0];
    if (!trial || trial.kind !== 'trial' || trial.status !== 'succeeded' || !trial.delivered_at || !trial.result || trial.payload_hash !== version) throw new Error('TRIAL_NOT_APPROVABLE');
    if(blockingActionReview(ownerReview(trial)?.report))throw Error('TRIAL_ACTION_NOT_ACCEPTABLE');
    if(['pending','running'].includes(trial.review_status))throw Error('TRIAL_REVIEW_PENDING');
    if(['different','uncertain','unavailable'].includes(trial.review_status)&&!acknowledgeReview)throw Error('TRIAL_REVIEW_REQUIRES_USER_DECISION');
    const newer = await c.query("SELECT 1 FROM public.production_jobs WHERE round_id=$1 AND kind='trial' AND created_at>(SELECT created_at FROM public.production_jobs WHERE id=$2) LIMIT 1", [trial.round_id, trial.id]);
    if (newer.rowCount) throw new Error('STALE_TRIAL');
    const changed=await c.query(`SELECT 1 FROM public.production_preparations p
      WHERE p.user_id=$1 AND p.profile_id=$2 AND p.task_id=$3 AND p.version=$4
      AND EXISTS(SELECT 1 FROM public.production_preparations n WHERE n.user_id=p.user_id AND n.profile_id=p.profile_id AND n.task_id=p.task_id AND n.created_at>p.created_at) LIMIT 1`,
      [userId,trial.profile_id,trial.task_id,version]);
    if(changed.rowCount)throw Error('PREPARATION_SUPERSEDED');
    const existing = (await c.query<ProductionJob>("SELECT * FROM public.production_jobs WHERE parent_id=$1 AND kind='final'", [id])).rows[0];
    if (existing) { await c.query('COMMIT'); return existing; }
    const nextId = randomUUID();
    const result = (await c.query<ProductionJob>(`INSERT INTO public.production_jobs(id,user_id,profile_id,task_id,kind,request_key,payload_encrypted,payload_hash,parent_id,round_id,prompt_id,workflow_version)
      VALUES($1,$2,$3,$4,'final',$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [nextId,userId,trial.profile_id,trial.task_id,'final:'+id,seal(nextId,unseal(id,trial.payload_encrypted)),trial.payload_hash,id,trial.round_id,randomUUID(),trial.workflow_version])).rows[0];
    await inheritH3Routing(c,trial,nextId,unseal<ProductionPayload>(id,trial.payload_encrypted));
    if(trial.review_status!=='not_required'){
      await c.query("UPDATE public.production_jobs SET review_status='pending' WHERE id=$1",[nextId]);result.review_status='pending';
    }
    if(acknowledgeReview)await c.query('UPDATE public.production_jobs SET review_acknowledged_at=now() WHERE id=$1',[id]);
    await c.query('UPDATE public.production_jobs SET approved_at=now() WHERE id=$1', [id]);
    await c.query('COMMIT'); return result;
  } catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
/** Caller acknowledges only after downloading and validating the server-owned artifact. */
export async function acknowledgeDelivery(userId: string, id: string, sha256: string) {
  const job = await ownedJob(userId, id);
  if (!job || job.status !== 'succeeded' || !job.result || sha256 !== job.result.artifact.sha256) throw new Error('DELIVERY_NOT_READY');
  if (job.kind === 'trial' || job.kind === 'final') {
    const unit=await productionVideoUnit(job);
    // 单镜成片也可能全部复用已确认试片，交付时才创建其成片计量单元。
    if(job.kind==='final')await reserveVideoUnit(userId,unit);
    const repair=await repairPlan(job);
    const proof=repair?(await shotRecord(job,repair.index))?.taskIds:job.result.taskIds;
    if(!proof?.length)throw Error("SHOT_DELIVERY_NOT_READY");
    await completeVideoUnit(userId,unit,proof);
  }
  await getPool().query('UPDATE public.production_jobs SET delivered_at=coalesce(delivered_at,now()) WHERE id=$1 AND user_id=$2', [id,userId]);
}

/** Explicit user-requested revision; the original and all unchanged shots remain intact. */
export async function repairFinalShot(userId:string,id:string,version:string,index:number,instruction:string,requestKey:string) {
  if(!Number.isInteger(index)||index<0||index>11||typeof instruction!=='string'||!instruction.trim()||instruction.length>1000||!/^[-\w:]{1,200}$/.test(requestKey))throw Error('SHOT_REPAIR_INVALID');
  const source=await ownedJob(userId,id);
  if(!source||source.kind!=='final'||!['succeeded','failed'].includes(source.status)||source.payload_hash!==version)throw Error('SHOT_REPAIR_SOURCE_INVALID');
  const payload=unseal<ProductionPayload>(id,source.payload_encrypted);
  if(isLocalCard(payload,index))throw Error('文字卡由后期按定稿排版，请在分镜中修改卡片文字或阅读时段。');
  if(!payload.shots[index]||!payload.shots.every(s=>s.body.model===payload.shots[0].body.model&&(((s.body.model==='MiniMax-H3'||s.body.model==='MiniMax-H3-Lite')&&s.path==='/v2/video_generation')||(s.body.model==='wan3.0-video'&&s.path===WAN_CREATE_PATH))))throw Error('SHOT_REPAIR_UNSUPPORTED');
  // Make recovery concrete before authorizing another paid generation. No provider request here.
  for(let i=0;i<payload.shots.length;i++)if(i!==index)await ensureShot(source,i);
  if(index===0)await ensureShot(source,0); // appearance reference for replacement first shot
  const c=await getPool().connect();
  try {
    await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['production:'+userId]);
    const locked=(await c.query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId])).rows[0];
    if(!locked||locked.payload_hash!==version||!['succeeded','failed'].includes(locked.status))throw Error('SHOT_REPAIR_SOURCE_INVALID');
    const old=(await c.query<ProductionJob>('SELECT * FROM public.production_jobs WHERE user_id=$1 AND request_key=$2',[userId,requestKey])).rows[0];
    if(old){const plan=await repairPlan(old);if(old.parent_id!==id||plan?.index!==index||plan.instruction!==instruction.trim())throw Error('IDEMPOTENCY_CONFLICT');await c.query('COMMIT');return old;}
    const child=await c.query("SELECT 1 FROM public.production_jobs WHERE parent_id=$1 AND kind='final'",[id]);
    if(child.rowCount)throw Error('SHOT_REPAIR_NEWER_VERSION');
    const active=await c.query("SELECT 1 FROM public.production_jobs WHERE user_id=$1 AND status IN ('queued','submitting','running','collecting','uncertain') LIMIT 8",[userId]);
    if(active.rows.length>=8)throw Error('PRODUCTION_QUEUE_FULL');
    const changed=await c.query(`SELECT 1 FROM public.production_preparations WHERE user_id=$1 AND profile_id=$2 AND task_id=$3 AND created_at>(SELECT created_at FROM public.production_preparations WHERE user_id=$1 AND profile_id=$2 AND task_id=$3 AND version=$4 ORDER BY created_at DESC LIMIT 1) LIMIT 1`,[userId,source.profile_id,source.task_id,version]);
    if(changed.rowCount)throw Error('PREPARATION_SUPERSEDED');
    const next=randomUUID();
    const job=(await c.query<ProductionJob>(`INSERT INTO public.production_jobs(id,user_id,profile_id,task_id,kind,request_key,payload_encrypted,payload_hash,parent_id,round_id,prompt_id,workflow_version,review_status)
      VALUES($1,$2,$3,$4,'final',$5,$6,$7,$8,$1,$9,$10,'pending') RETURNING *`,[next,userId,source.profile_id,source.task_id,requestKey,seal(next,payload),version,id,randomUUID(),source.workflow_version])).rows[0];
    await c.query("INSERT INTO public.production_operations(job_id,operation,status,response_encrypted) VALUES($1,'shot-repair','completed',$2)",[next,seal(next+':shot-repair',{index,instruction:instruction.trim(),sourceId:id})]);
    await inheritH3Routing(c,source,next,payload);
    await c.query('COMMIT');return job;
  }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
}
