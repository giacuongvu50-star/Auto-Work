import {getPool} from '@/lib/db/client';
import {loadUserEntitlements} from '@/lib/billing/entitlements';
import type {PoolClient} from 'pg';
export type VideoUnit = {key:string;phase:'trial'|'final'|'standalone'};
export class VideoQuotaError extends Error {}
export class VideoPendingError extends Error {}
const dayStart="date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'";
export function parseVideoUnit(value:unknown):VideoUnit {
 const v=value as VideoUnit;
 if(!v || !/^[A-Za-z0-9:_-]{1,240}$/.test(v.key) || !['trial','final','standalone'].includes(v.phase))throw Error('视频计数参数无效');
 return {key:v.key,phase:v.phase};
}
export async function videoUsage(userId:string){
 const plan=await loadUserEntitlements(userId);if(!plan||!Number.isFinite(plan.entitlements.videoDailyQuota)||plan.entitlements.videoDailyQuota<0)throw new VideoQuotaError();
 const result=await getPool().query<{used:string;pending:string}>(`SELECT count(*) FILTER(WHERE completed_at>=${dayStart}) AS used,count(*) FILTER(WHERE completed_at IS NULL AND reserved_until>now()) AS pending FROM public.video_usage_units WHERE user_id=$1`,[userId]);
 return {dailyQuota:plan.entitlements.videoDailyQuota,usedToday:Number(result.rows[0]?.used??0),pending:Number(result.rows[0]?.pending??0),planId:plan.planId};
}
/** 同一次交付恢复复用占位；新生成版本须使用新标识，占位不是成功次数。 */
export async function reserveVideoUnit(userId:string,unit:VideoUnit,onReserved?:(client:PoolClient)=>Promise<void>){
 const plan=await loadUserEntitlements(userId);if(!plan||!Number.isFinite(plan.entitlements.videoDailyQuota)||plan.entitlements.videoDailyQuota<0)throw new VideoQuotaError();
 const c=await getPool().connect();try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`video-unit:${userId}`]);
  const old=(await c.query('SELECT phase,completed_at,reserved_until>now() AS active FROM public.video_usage_units WHERE user_id=$1 AND unit_key=$2',[userId,unit.key])).rows[0];
  if(old&&old.phase!==unit.phase)throw Error('视频计数阶段不一致');
  if(!old?.completed_at&&!old?.active){
   const counts=(await c.query(`SELECT count(*) FILTER(WHERE completed_at>=${dayStart})::int AS used,count(*) FILTER(WHERE completed_at IS NULL AND reserved_until>now())::int AS pending FROM public.video_usage_units WHERE user_id=$1`,[userId])).rows[0];
   if(counts.used>=plan.entitlements.videoDailyQuota)throw new VideoQuotaError();
   if(counts.used+counts.pending>=plan.entitlements.videoDailyQuota)throw new VideoPendingError();
  }
  await c.query("INSERT INTO public.video_usage_units(user_id,unit_key,phase) VALUES($1,$2,$3) ON CONFLICT(user_id,unit_key) DO UPDATE SET reserved_until=now()+interval '30 minutes'",[userId,unit.key,unit.phase]);
  await onReserved?.(c);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** 只接受本账号、同阶段、提供方已成功的任务；交付重试保持第一次记账日期。 */
export async function completeVideoUnit(userId:string,unit:VideoUnit,taskIds:string[]){
 if(!Array.isArray(taskIds)||!taskIds.length||taskIds.length>12||taskIds.some(id=>!/^[A-Za-z0-9_-]{1,200}$/.test(id)))throw Error('缺少视频结果');
 const plan=await loadUserEntitlements(userId);
 const c=await getPool().connect();try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`video-unit:${userId}`]);
  const own=(await c.query('SELECT phase,completed_at FROM public.video_usage_units WHERE user_id=$1 AND unit_key=$2',[userId,unit.key])).rows[0];
  if(!own||own.phase!==unit.phase)throw Error('找不到视频阶段');
  // 成片可包含同轮已确认的试片；其他任务或轮次不得作为交付凭证。
  const trialKey=unit.phase==='final'?unit.key.replace(/:final$/,':trial'):unit.key;
  const proof=await c.query("SELECT task_id FROM public.ai_media_requests WHERE user_id=$1 AND task_id=ANY($2::text[]) AND video_unit_key=ANY($3::text[]) AND status='ready'",[userId,taskIds,[unit.key,trialKey]]);
  if(new Set(proof.rows.map(r=>r.task_id)).size!==new Set(taskIds).size)throw Error('视频尚未成功返回');
  if(!own.completed_at){const used=(await c.query(`SELECT count(*)::int AS n FROM public.video_usage_units WHERE user_id=$1 AND completed_at>=${dayStart}`,[userId])).rows[0].n;if(!plan||used>=plan.entitlements.videoDailyQuota)throw new VideoQuotaError();}
  await c.query('UPDATE public.video_usage_units SET completed_at=coalesce(completed_at,now()) WHERE user_id=$1 AND unit_key=$2',[userId,unit.key]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function releaseRejectedVideoUnit(requestId:string){
 await getPool().query(`UPDATE public.video_usage_units u SET reserved_until=now() FROM public.ai_media_requests r WHERE r.id=$1 AND u.user_id=r.user_id AND u.unit_key=r.video_unit_key AND u.completed_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.ai_media_requests other WHERE other.user_id=u.user_id AND other.video_unit_key=u.unit_key AND other.status<>'rejected')`,[requestId]);
}
