import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { markMedia, ownedMedia, reserveMedia } from '@/lib/ai/mediaUsage';
import { productionVideoUnit } from '../jobs/billing';
import { seal, unseal } from '../config';
import { buildCloudH3Graph, cloudH3Origin, type CloudH3Config } from './cloudH3Graph';
import type { MediaSpec, ProductionJob } from '../contracts';

/** Operator-owned connection. No model API credentials leave the broker. */
export async function cloudH3Config(): Promise<CloudH3Config> {
  const file = process.env.GRAVITY_H3_COMFY_CONFIG ?? path.resolve(process.cwd(),'../../work/runtime/h3-cloud/connection.json');
  const c = JSON.parse(await readFile(file,'utf8'));
  if (c.enabled !== true || typeof c.model !== 'string' || typeof c.clip !== 'string') throw Error('CLOUD_H3_NOT_CONFIGURED');
  return {...c,origin:cloudH3Origin(c.origin)};
}
async function request(origin:string, route:string, init:RequestInit={}) {
  const response=await fetch(origin+route,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error(response.status===400?'CLOUD_H3_REJECTED':'CLOUD_H3_UNAVAILABLE');
  return response.json();
}
interface Checkpoint { origin:string; taskId:string; requestId:string }
export async function cloudH3Operation(job:ProductionJob,index:number,operation:'submit'|'query'|'file',spec:MediaSpec,packet:Record<string,any>={}):Promise<Response>{
  if(!job.user_id||spec.path!=='/v2/video_generation')return Response.json({code:'MEDIA_SERVICE_NOT_READY'},{status:400});
  const op='cloud-h3:'+index, db=getPool();
  const row=(await db.query('SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2',[job.id,op])).rows[0];
  const checkpoint=row?.response_encrypted?unseal<Checkpoint>(job.id+':'+op,row.response_encrypted):null;
  if(operation!=='submit'){
    if(!checkpoint)return Response.json({code:'MEDIA_QUERY_FAILED'},{status:409});
    const origin=cloudH3Origin(checkpoint.origin);
    const owned=await ownedMedia(job.user_id,checkpoint.taskId,undefined);
    if(!owned||owned.id!==checkpoint.requestId||owned.base_url!==origin)throw Error('CLOUD_H3_OWNERSHIP');
    try{
      const history=await request(origin,'/history/'+checkpoint.taskId), entry=history[checkpoint.taskId];
      if(entry?.status?.status_str==='error'){
        await markMedia(checkpoint.requestId,'rejected');
        return Response.json({task:{id:checkpoint.taskId,status:'failed'}});
      }
      if(entry?.status?.completed){
        const outputs=Object.values(entry.outputs??{}) as any[];
        const files=outputs.flatMap(o=>o.gifs??[]).filter(f=>f.type==='output'&&f.subfolder==='gravity'&&typeof f.filename==='string'&&f.filename.startsWith(checkpoint.taskId+'_')&&/^[a-zA-Z0-9_-]+\.mp4$/.test(f.filename));
        if(files.length!==1)throw Error('CLOUD_H3_RESULT_INVALID');
        const url=origin+'/view?'+new URLSearchParams({filename:files[0].filename,subfolder:'gravity',type:'output'});
        await markMedia(checkpoint.requestId,'ready');
        return Response.json({task:{id:checkpoint.taskId,status:'succeeded',content:{url}}});
      }
      // Missing history never authorizes a fresh POST.
      return Response.json({task:{id:checkpoint.taskId,status:'processing'}});
    }catch{return Response.json({code:'MEDIA_QUERY_FAILED'},{status:503});}
  }
  if(checkpoint)return Response.json({task_id:checkpoint.taskId});
  let requestId:string|undefined,dispatched=false;
  try{
    const config:CloudH3Config=packet.executorConfig??await cloudH3Config(),taskId=randomUUID();
    cloudH3Origin(config.origin);
    const content=spec.body.content as any[];
    const refs=Array.isArray(content)?content.filter(c=>c.type!=='text'):[];
    const files=refs.map(c=>{
      const video=c.type==='video_url',type=video?'video' as const:'image' as const;
      const value=c[video?'video_url':'image_url']?.url;
      const match=typeof value==='string'?/^data:(video\/mp4|image\/png|image\/jpeg);base64,([A-Za-z0-9+/]+=*)$/.exec(value):null;
      if(!match)throw Error('CLOUD_H3_REFERENCE_INVALID');
      const bytes=Buffer.from(match[2],'base64');if(bytes.length>28*1024*1024||!bytes.length)throw Error('CLOUD_H3_REFERENCE_SIZE');
      const name='gravity-'+createHash('sha256').update(bytes).digest('hex')+(video?'.mp4':match[1]==='image/png'?'.png':'.jpg');
      return {type,name,bytes,mime:match[1]};
    });
    const graph=buildCloudH3Graph(config,spec.body,taskId,files,packet.brief?.audio!=='silent');
    const nodes=await request(config.origin,'/object_info');
    for(const node of Object.values(graph))if(!nodes[node.class_type])throw Error('CLOUD_H3_NODE_MISSING');
    if(!nodes.UNETLoader.input.required.unet_name[0].includes(config.model)||!nodes.CLIPLoader.input.required.clip_name[0].includes(config.clip))throw Error('CLOUD_H3_MODEL_MISSING');
    for(const file of files){
      const form=new FormData();form.set('image',new Blob([file.bytes],{type:file.mime}),file.name);form.set('type','input');form.set('overwrite','false');
      const saved=await request(config.origin,'/upload/image',{method:'POST',body:form});
      if(saved.name!==file.name||saved.subfolder)throw Error('CLOUD_H3_UPLOAD_MISMATCH');
    }
    requestId=await reserveMedia(job.user_id,'video',spec.path,config.origin,await productionVideoUnit(job),'comfy-'+job.id+'-'+index);
    // Durable identity before POST: recovery may query this ID, never submit again.
    const saved:Checkpoint={origin:config.origin,taskId,requestId};
    const inserted=await db.query("INSERT INTO public.production_operations(job_id,operation,status,response_encrypted) VALUES($1,$2,'started',$3) ON CONFLICT DO NOTHING RETURNING job_id",[job.id,op,seal(job.id+':'+op,saved)]);
    if(!inserted.rowCount)throw Error('CLOUD_H3_DUPLICATE');
    await markMedia(requestId,'submitted',taskId);dispatched=true;
    const response=await fetch(config.origin+'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt_id:taskId,client_id:'gravity-'+job.id,prompt:graph}),redirect:'error',signal:AbortSignal.timeout(120000)});
    if(response.status===400){await markMedia(requestId,'rejected');return Response.json({code:'MEDIA_PROVIDER_REJECTED'},{status:400});}
    if(!response.ok)throw Error('CLOUD_H3_SUBMISSION_UNKNOWN');
    const result=await response.json();if(result.prompt_id!==taskId)throw Error('CLOUD_H3_SUBMISSION_UNKNOWN');
    await db.query("UPDATE public.production_operations SET status='completed',updated_at=now() WHERE job_id=$1 AND operation=$2",[job.id,op]);
    return Response.json({task_id:taskId});
  }catch(e){
    // Safe diagnostic codes only, no provider messages, prompts, credentials or URLs.
    console.warn('cloud_h3_failure',{jobId:job.id,operation,code:e instanceof Error&&/^CLOUD_H3_[A-Z_]+$/.test(e.message)?e.message:'CLOUD_H3_UNAVAILABLE'});
    if(requestId&&!dispatched)await markMedia(requestId,'rejected');
    return Response.json({code:dispatched?'MEDIA_SUBMISSION_UNKNOWN':'MEDIA_SERVICE_NOT_READY'},{status:dispatched?503:400});
  }
}
