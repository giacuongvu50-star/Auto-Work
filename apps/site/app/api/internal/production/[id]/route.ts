import type {H3ShootingPlan} from '@gravity/core';
import { getPool } from '@/lib/db/client';
import { productionVideoUnit } from '@/lib/production/jobs/billing';
import { ensureShot, repairPlan, shotBytes, shotRecord, shotExecutionPlan, saveShot } from '@/lib/production/delivery/shots';
import { authorizedNode, unseal } from '@/lib/production/config';
import { brokerJob, brokerOperation } from '@/lib/production/providers/broker';
import { artifactResponse } from '@/lib/production/delivery/artifacts';
import { boundedJson } from '@/lib/ai/mediaInput';
import { videoParameters, type ProductionPayload } from '@/lib/production/contracts';
import { reserveVideoUnit } from '@/lib/ai/videoUsage';
export const runtime = 'nodejs';
export const maxDuration = 240;
type Params = { params: Promise<{ id: string }> };
export async function GET(req: Request, context: Params) {
  const { id } = await context.params;
  if (!authorizedNode(req,id)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const job = await brokerJob(id);
  if (!job || !['submitting','running','collecting'].includes(job.status) || job.kind === 'diagnostic') return Response.json({ error: 'Job unavailable' }, { status: 409 });
  if(job.kind!=='image'&&req.headers.get('X-Gravity-Shot-Protocol')!=='1')return Response.json({error:'Executor update required'},{status:409});
  const parent = job.parent_id ? await brokerJob(job.parent_id) : null;
  const repair=await repairPlan(job);
  if (job.kind === 'final' && (!parent || parent.payload_hash !== job.payload_hash || parent.user_id !== job.user_id || (repair ? repair.sourceId!==parent.id||!['succeeded','failed'].includes(parent.status) : !parent.approved_at||parent.status!=='succeeded'))) return Response.json({ error: 'Approval required' }, { status: 409 });
  if (job.kind === 'final' && job.user_id) {
    try { await reserveVideoUnit(job.user_id,await productionVideoUnit(job)); }
    catch { return Response.json({ error:'Video quota unavailable' },{status:409}); }
  }
  if (new URL(req.url).searchParams.get('artifact') === 'trial') return parent ? artifactResponse(parent) : Response.json({ error: 'Missing trial' }, { status: 404 });
  const payload = unseal<ProductionPayload>(job.id,job.payload_encrypted);
  const requested=new URL(req.url).searchParams.get('shot');
  if(requested!==null){
    const index=Number(requested);if(!/^\d+$/.test(requested)||!payload.shots[index])return Response.json({error:'Invalid shot'},{status:400});
    try{return new Response(await shotBytes(job,index),{headers:{'Content-Type':'video/mp4','Cache-Control':'no-store'}});}catch{return Response.json({error:'Shot unavailable'},{status:409});}
  }
  const plan=await shotExecutionPlan(job,payload);
  const saved=await Promise.all(plan.indices.map(index=>plan.generateIndices.includes(index)?shotRecord(job,index):ensureShot(job,index)));
  return Response.json({kind:job.kind,checkpointProtocol:1,shotIndices:plan.indices,
    shotTaskIds:Object.fromEntries(plan.indices.map((i,n)=>[i,saved[n]?.taskIds??[]])),
    reuseIndices:plan.indices.filter((i,n)=>!plan.generateIndices.includes(i)||!!saved[n]),
    trialTaskIds:parent?.result?.taskIds??[],requestDurations:payload.shots.map(s=>videoParameters(s).duration??null),durations:payload.shots.map((s,i)=>(payload.creativePacket.h3Plan as H3ShootingPlan|undefined)?.[i]?.keepSeconds??videoParameters(s).duration??null),requiresAudio:payload.creativePacket.requiresAudio===true},{headers:{'Cache-Control':'no-store'}});
}
export async function POST(req: Request, context: Params) {
  const { id } = await context.params;
  if (!authorizedNode(req,id)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await boundedJson(req.body,1024);
    if (!body || !['submit','query','file'].includes(body.operation) || !Number.isInteger(body.index)) throw new Error();
    const job = await brokerJob(id); if (!job) throw new Error();
    const result = await brokerOperation(job,body.index,body.operation);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ error: 'Production operation unavailable' }, { status: 409 }); }
}

export async function PUT(req:Request,context:Params){
  const {id}=await context.params;if(!authorizedNode(req,id))return Response.json({error:'Unauthorized'},{status:401});
  const requested=new URL(req.url).searchParams.get('shot');
  if(requested===null||!/^\d+$/.test(requested))return Response.json({error:'Invalid shot'},{status:400});
  const job=await brokerJob(id),index=Number(requested);
  if(!job||!['running','submitting','collecting'].includes(job.status)||!Number.isInteger(index)||index<0||index>11)return Response.json({error:'Job unavailable'},{status:409});
  try {
    const chunks:Uint8Array[]=[];let size=0;
    if(!req.body)throw Error();for await(const chunk of req.body as unknown as AsyncIterable<Uint8Array>){size+=chunk.length;if(size>96*1024*1024)throw Error();chunks.push(chunk);}
    const op='submit:'+index;
    const row=(await getPool().query("SELECT response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2 AND status='completed'",[id,op])).rows[0];
    if(!row)throw Error();
    const submitted=unseal<{task_id:string}>(id+':'+op,row.response_encrypted);
    if(typeof submitted.task_id!=='string')throw Error();
    return Response.json(await saveShot(job,index,Buffer.concat(chunks),[submitted.task_id]));
  }catch{return Response.json({error:'Shot checkpoint failed'},{status:409});}
}
