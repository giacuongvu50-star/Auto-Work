import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { parseProductionReview, type ProductionReview } from '@gravity/core';
import { getPool } from '@/lib/db/client';
import { executeVideoAnalysis } from '@/lib/ai/executeVideoAnalysis';
import { storageRoot, seal, unseal } from '../config';
import type { ProductionJob, ProductionPayload } from '../contracts';
import type { CreativePacket } from '../planning/preparation';
import { analysisMediaFile } from '../delivery/media';
export interface SavedReview { version:string; artifactHash:string; report:ProductionReview }
export function ownerReview(job:ProductionJob):SavedReview|null {
  if(!job.review_encrypted||!job.result)return null;
  const review=unseal<SavedReview>('review:'+job.id,job.review_encrypted);
  if(review.version!==job.payload_hash||review.artifactHash!==job.result.artifact.sha256)return null;
  return review;
}
export async function retryUnavailableReview(userId:string,id:string,sha256:string) {
  const result=await getPool().query(`UPDATE public.production_jobs SET review_status='pending',review_started_at=NULL,review_encrypted=NULL,error_code=NULL
    WHERE id=$1 AND user_id=$2 AND status='succeeded' AND review_status IN ('unavailable','uncertain','different','close') AND approved_at IS NULL
    AND result->'artifact'->>'sha256'=$3 RETURNING *`,[id,userId,sha256]);
  if(!result.rowCount)throw Error('REVIEW_NOT_RETRYABLE');return result.rows[0] as ProductionJob;
}
/** One durable claim per review. A crash becomes unavailable; it never silently repeats a paid analysis. */
export async function reviewTick(deps={normalize:analysisMediaFile,execute:executeVideoAnalysis}) {
  const db=getPool();
  await db.query("UPDATE public.production_jobs SET review_status='unavailable' WHERE review_status='running' AND review_started_at<now()-interval '2 minutes'");
  const job=(await db.query<ProductionJob>(`WITH candidate AS (
    SELECT id FROM public.production_jobs WHERE status='succeeded' AND review_status='pending' AND user_id IS NOT NULL
    ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE public.production_jobs j SET review_status='running',review_started_at=now() FROM candidate c WHERE j.id=c.id RETURNING j.*`)).rows[0];
  if(!job)return false;
  try {
    const payload=unseal<ProductionPayload>(job.id,job.payload_encrypted),packet=payload.creativePacket as unknown as CreativePacket;
    const artifact=job.result?.artifact;
    if(packet.source!=='professional-workflow'||!artifact||artifact.filename!==job.id+'.mp4')throw Error('REVIEW_INPUT_MISSING');
    const source=path.join(storageRoot(),artifact.filename),hash=createHash('sha256');let size=0;
    for await(const chunk of createReadStream(source)){size+=chunk.length;if(size>artifact.bytes)throw Error('REVIEW_ARTIFACT_CHANGED');hash.update(chunk);}
    if(size!==artifact.bytes||hash.digest('hex')!==artifact.sha256)throw Error('REVIEW_ARTIFACT_CHANGED');
    const media=await deps.normalize(source,undefined,undefined,{timeoutMs:20000});
    const shotIds=(job.kind==='trial'?packet.script.shots.slice(0,1):packet.script.shots).map(s=>s.id);
    const duration=job.kind==='trial'?packet.script.shots[0].end:packet.brief.duration;
    if(Math.abs(media.duration-duration)>(job.kind==='trial'?.5:.2)||packet.brief.audio==='native'&&!media.hasAudio)throw Error('REVIEW_MEDIA_INVALID');
    const spec=payload.shots[0];
    const submitted=(spec?.body.input as any)?.media?.find((m:any)=>m.type==='reference_video')?.url??(spec?.body.content as any[])?.find((m:any)=>m.type==='video_url')?.video_url?.url;
    const referenceExcerpt=job.kind==='trial'&&typeof submitted==='string';
    const referenceVideo=referenceExcerpt?submitted:packet.referenceVideo;
    const videos=referenceVideo?[referenceVideo,media.data]:[media.data];
    const response=await deps.execute(new Request('http://production.internal/api/v1/proxy/video-analysis',{
      method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(65_000),
      body:JSON.stringify({operation:'production-review',referenceExcerpt,videos,brief:packet.brief,reference:packet.reference,script:packet.script,shotIds})
    }),job.user_id!);
    if(!response.ok)throw Error(response.status===429?'REVIEW_RATE_LIMIT':response.status===402?'REVIEW_QUOTA':'REVIEW_SERVICE_UNAVAILABLE');
    const report=parseProductionReview((await response.json()).result,packet.script,shotIds);
    const saved:SavedReview={version:job.payload_hash,artifactHash:artifact.sha256,report};
    await db.query("UPDATE public.production_jobs SET review_status=$2,review_encrypted=$3 WHERE id=$1 AND review_status='running' AND payload_hash=$4 AND result->'artifact'->>'sha256'=$5",
      [job.id,report.verdict,seal('review:'+job.id,saved),job.payload_hash,artifact.sha256]);
  }catch(error){
    const code=error instanceof Error&&['REVIEW_RATE_LIMIT','REVIEW_QUOTA','REVIEW_SERVICE_UNAVAILABLE','REVIEW_MEDIA_INVALID','REVIEW_ARTIFACT_CHANGED'].includes(error.message)?error.message:'REVIEW_INCOMPLETE';
    await db.query("UPDATE public.production_jobs SET review_status='unavailable',error_code=$2 WHERE id=$1 AND review_status='running'",[job.id,code]);
  }
  return true;
}
