import {reserveVideoUnit,releaseRejectedVideoUnit,type VideoUnit} from './videoUsage';
import {randomUUID} from 'node:crypto';
import {getPool} from '@/lib/db/client';
import {loadUserEntitlements} from '@/lib/billing/entitlements';
import type {MediaKind} from './mediaInput';
export class MediaQuotaError extends Error {}
export class MediaUnitConflictError extends Error {}
export async function reserveMedia(userId:string,kind:MediaKind,path:string,baseUrl:string,unit?:VideoUnit,requestKey?:string){
 if(kind==='video'){
  const id=randomUUID();const billing=unit??{key:id+':standalone',phase:'standalone' as const};
  await reserveVideoUnit(userId,billing,async client=>{
   const settled=await client.query('SELECT 1 FROM public.video_usage_units WHERE user_id=$1 AND unit_key=$2 AND completed_at IS NOT NULL',[userId,billing.key]);
   const prior=billing.phase==='final'?null:await client.query("SELECT 1 FROM public.ai_media_requests WHERE user_id=$1 AND video_unit_key=$2 AND status<>'rejected' LIMIT 1",[userId,billing.key]);
   if(settled.rowCount||prior?.rowCount)throw new MediaUnitConflictError();
   await client.query('INSERT INTO public.ai_media_requests(id,user_id,kind,api_path,base_url,video_unit_key,request_key) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,userId,kind,path,baseUrl,billing.key,requestKey??null]);
  });return id;
 }
 const plan=await loadUserEntitlements(userId);if(!plan)throw new MediaQuotaError();
 const limit=kind==='image'?plan.entitlements.imageDailyQuota:100;
 if(!Number.isFinite(limit)||limit<=0)throw new MediaQuotaError();
 const client=await getPool().connect();try{
  await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`ai-media:${userId}:${kind}`]);
  const result=await client.query<{count:string}>("SELECT count(*) FROM public.ai_media_requests WHERE user_id=$1 AND kind=$2 AND status<>'rejected' AND created_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'",[userId,kind]);
  if(Number(result.rows[0]?.count)>=limit)throw new MediaQuotaError();
  const id=randomUUID();await client.query('INSERT INTO public.ai_media_requests(id,user_id,kind,api_path,base_url) VALUES($1,$2,$3,$4,$5)',[id,userId,kind,path,baseUrl]);await client.query('COMMIT');return id;
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
export async function markMedia(id:string,status:'submitted'|'rejected'|'completed'|'ready',taskId?:string){await getPool().query("UPDATE public.ai_media_requests SET status=$2,task_id=coalesce($3,task_id) WHERE id=$1 AND status<>'ready'",[id,status,taskId??null]);if(status==='rejected')await releaseRejectedVideoUnit(id);}
export async function ownedMedia(userId:string,taskId:string|undefined,fileId:string|undefined){
 return (await getPool().query<{id:string;base_url:string;api_path:string;video_unit_key:string|null}>(`SELECT id,base_url,api_path,video_unit_key FROM public.ai_media_requests WHERE user_id=$1 AND ${taskId?'task_id':'file_id'}=$2 LIMIT 1`,[userId,taskId??fileId])).rows[0];
}
export async function recordMediaFile(id:string,fileId:string){await getPool().query('UPDATE public.ai_media_requests SET file_id=$2 WHERE id=$1',[id,fileId]);}

export async function previousMediaRequest(userId:string,requestKey:string){return (await getPool().query<{task_id:string|null;status:string;video_unit_key:string}>('SELECT task_id,status,video_unit_key FROM public.ai_media_requests WHERE user_id=$1 AND request_key=$2',[userId,requestKey])).rows[0];}
export async function adoptVideoUnit(userId:string,requestId:string,unit:VideoUnit){
 await reserveVideoUnit(userId,unit);
 await getPool().query('UPDATE public.ai_media_requests SET video_unit_key=$3 WHERE id=$1 AND user_id=$2 AND video_unit_key IS NULL',[requestId,userId,unit.key]);
}

export async function releaseRejectedRequestKey(userId:string,requestKey:string){await getPool().query("UPDATE public.ai_media_requests SET request_key=NULL WHERE user_id=$1 AND request_key=$2 AND status='rejected'",[userId,requestKey]);}
