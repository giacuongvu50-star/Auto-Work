import {isLocalCard} from '../delivery/shots';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db/client';
import { resolveAIService } from '@/lib/ai/serviceConfig';
import { cloudH3Config } from './cloudH3';
import { buildCloudH3Graph, type CloudH3Config } from './cloudH3Graph';
import { seal, unseal } from '../config';
import type { MediaSpec, ProductionJob, ProductionPayload } from '../contracts';

const OP = 'h3-execution-route';
export type H3Route = { executor:'xiangong-h3'; config:CloudH3Config } | { executor:'minimax-api' };
type Decision = { policy:'compute-first'; route?:H3Route };
const probeShot:MediaSpec = {path:'/v2/video_generation',body:{model:'MiniMax-H3',resolution:'768P',ratio:'16:9',duration:8,content:[{type:'text',text:'readiness check'},{type:'video_url',role:'reference_video'}]}};

/** Read-only readiness: no uploads, queue submissions, or billed model calls. */
export async function availableH3(shots:MediaSpec[]=[probeShot]):Promise<CloudH3Config|null> {
  try {
    const config=await cloudH3Config();
    const response=await fetch(config.origin+'/object_info',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)return null;
    const nodes=await response.json();
    for(const spec of shots){
      if(spec.path!=='/v2/video_generation')return null;
      const content=spec.body.content as {type:string}[];
      const files=content.filter(c=>c.type!=='text').map((c,i)=>({type:c.type==='video_url'?'video' as const:'image' as const,name:'reference-'+i}));
      const graph=buildCloudH3Graph(config,spec.body,'00000000-0000-0000-0000-000000000000',files);
      for(const node of Object.values(graph))if(!nodes[node.class_type])return null;
    }
    if(!nodes.UNETLoader.input.required.unet_name[0].includes(config.model)||!nodes.CLIPLoader.input.required.clip_name[0].includes(config.clip))return null;
    const vaes=nodes.VAELoader.input.required.vae_name[0];
    if(!['minimax_h3_video_vae_fp16.safetensors','minimax_h3_audio_vae_fp32.safetensors'].every(v=>vaes.includes(v)))return null;
    return config;
  } catch { return null; }
}

export async function h3Availability() {
  const [cloud,api]=await Promise.all([availableH3(),resolveAIService('minimax').then(Boolean).catch(()=>false)]);
  return {policy:'compute-first' as const,computeAvailable:!!cloud,apiConfigured:api,nextExecutor:cloud?'xiangong-h3' as const:api?'minimax-api' as const:null};
}

/** Written in the job creation transaction; old jobs deliberately have no marker. */
export async function registerH3Routing(db:PoolClient,id:string,payload:ProductionPayload) {
  if(payload.creativePacket.source!=='professional-workflow'||!payload.shots.every(s=>s.path==='/v2/video_generation'&&s.body.model==='MiniMax-H3'))return;
  await db.query("INSERT INTO public.production_operations(job_id,operation,status,response_encrypted) VALUES($1,$2,'completed',$3)",[id,OP,seal(id+':'+OP,{policy:'compute-first'})]);
}

/** Select once before any submit claim. Query failures never authorize a switch. */
export async function jobH3Route(job:ProductionJob,payload:ProductionPayload,operation:'submit'|'query'|'file'):Promise<H3Route|null> {
  if(!['trial','final'].includes(job.kind)||!payload.shots.every(s=>s.path==='/v2/video_generation'&&s.body.model==='MiniMax-H3'))return null;
  const db=await getPool().connect();
  try {
    await db.query('BEGIN');
    const row=(await db.query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2 FOR UPDATE',[job.id,OP])).rows[0];
    if(!row){
      await db.query('COMMIT');
      // Existing paid jobs retain the provider recorded in their original snapshot.
      return payload.creativePacket.videoExecutor==='xiangong-h3'?{executor:'xiangong-h3',config:payload.creativePacket.executorConfig as CloudH3Config}:{executor:'minimax-api'};
    }
    const decision=unseal<Decision>(job.id+':'+OP,row.response_encrypted);
    if(!decision.route){
      if(operation!=='submit')throw Error('PROVIDER_TASK_MISSING');
      const started=await db.query("SELECT 1 FROM public.production_operations WHERE job_id=$1 AND (operation LIKE 'submit:%' OR operation LIKE 'cloud-h3:%') LIMIT 1",[job.id]);
      if(started.rowCount)throw Error('PROVIDER_SUBMISSION_UNKNOWN');
      const config=await availableH3(payload.shots.filter((_,i)=>!isLocalCard(payload,i)));
      if(config)decision.route={executor:'xiangong-h3',config};
      else if(await resolveAIService('minimax'))decision.route={executor:'minimax-api'};
      else throw Error('MEDIA_SERVICE_NOT_READY');
      await db.query('UPDATE public.production_operations SET response_encrypted=$3,updated_at=now() WHERE job_id=$1 AND operation=$2',[job.id,OP,seal(job.id+':'+OP,decision)]);
    }
    await db.query('COMMIT');return decision.route;
  } catch(e){await db.query('ROLLBACK');throw e;} finally{db.release();}
}

export async function h3JobExecutors(ids:string[]) {
  if(!ids.length)return new Map<string,string>();
  const rows=(await getPool().query('SELECT job_id,response_encrypted FROM public.production_operations WHERE job_id=ANY($1::text[]) AND operation=$2',[ids,OP])).rows;
  return new Map<string,string>(rows.map(row=>[row.job_id,unseal<Decision>(row.job_id+':'+OP,row.response_encrypted).route?.executor??'pending']));
}

/** Continuations inherit the route that actually produced the reviewed output. Never re-probe for another provider. */
export async function inheritH3Routing(db:PoolClient,parent:ProductionJob,id:string,payload:ProductionPayload) {
  if(!payload.shots.every(s=>s.path==='/v2/video_generation'&&s.body.model==='MiniMax-H3'))return;
  const row=(await db.query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[parent.id,OP])).rows[0];
  const decision:Decision=row?unseal<Decision>(parent.id+':'+OP,row.response_encrypted):{policy:'compute-first',route:payload.creativePacket.videoExecutor==='xiangong-h3'?{executor:'xiangong-h3',config:payload.creativePacket.executorConfig as CloudH3Config}:{executor:'minimax-api'}};
  if(!decision.route)throw Error('TRIAL_EXECUTOR_NOT_RECORDED');
  await db.query("INSERT INTO public.production_operations(job_id,operation,status,response_encrypted) VALUES($1,$2,'completed',$3)",[id,OP,seal(id+':'+OP,decision)]);
}
