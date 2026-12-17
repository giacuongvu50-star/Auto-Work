import { repairPlan } from '../delivery/shots';
import {getPool} from '@/lib/db/client';
import {parseVideoUnit,type VideoUnit} from '@/lib/ai/videoUsage';
import type {ProductionJob} from '../contracts';

/** 新试片按任务独立计量；已提交任务沿用原标识，避免更新后补扣。 */
export async function productionVideoUnit(job:ProductionJob):Promise<VideoUnit>{
 if(!job.user_id||!['trial','final'].includes(job.kind))throw Error('INVALID_VIDEO_JOB');
 const saved=await getPool().query<{video_unit_key:string}>(`SELECT DISTINCT video_unit_key FROM public.ai_media_requests
   WHERE user_id=$1 AND request_key LIKE $2 AND video_unit_key IS NOT NULL`,[job.user_id,`comfy-${job.id}-%`]);
 if(saved.rows.length>1)throw Error('VIDEO_UNIT_CONFLICT');
 if(saved.rows[0])return parseVideoUnit({key:saved.rows[0].video_unit_key,phase:job.kind});
 if(job.kind==='final'){
  if(await repairPlan(job))return {key:`comfy:${job.id}:final`,phase:'final'};
  const parent=(await getPool().query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1 AND user_id=$2',[job.parent_id,job.user_id])).rows[0];
  if(!parent||parent.kind!=='trial'||parent.task_id!==job.task_id||parent.profile_id!==job.profile_id)throw Error('INVALID_TRIAL_PARENT');
  const trial=await productionVideoUnit(parent);
  return parseVideoUnit({key:trial.key.replace(/:trial$/,':final'),phase:'final'});
 }
 return {key:`comfy:${job.id}:trial`,phase:'trial'};
}
