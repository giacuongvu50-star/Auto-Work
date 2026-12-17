import { continuitySpec, repairPlan, shotExecutionPlan } from '../delivery/shots';
import {executeWan} from '@/lib/ai/executeWan';
import {WAN_CREATE_PATH,WAN_QUERY_PATH} from '../../../../../packages/core/src/providers/wan';
import { MEDIA_SERVICE_MESSAGES } from '../../../../../packages/core/src/providers/mediaServiceErrors';
import { getPool } from '@/lib/db/client';
import { executeMiniMax } from '@/lib/ai/executeMiniMax';
import { previousMediaRequest } from '@/lib/ai/mediaUsage';
import { seal, unseal } from '../config';
import type { ProductionJob, ProductionPayload } from '../contracts';
import {productionVideoUnit} from '../jobs/billing';
import {cloudH3Operation} from './cloudH3';
import {jobH3Route} from './h3Routing';

export async function brokerJob(id: string) {
  return (await getPool().query<ProductionJob>('SELECT * FROM public.production_jobs WHERE id=$1', [id])).rows[0];
}
export async function brokerOperation(job: ProductionJob, index: number, operation: 'submit' | 'query' | 'file') {
  if (!job.user_id || !['running','submitting','collecting'].includes(job.status)) throw new Error('JOB_NOT_RUNNING');
  if (job.kind === 'final') {
    const parent = job.parent_id ? await brokerJob(job.parent_id) : null;
    const repair=await repairPlan(job);
    if (!parent || parent.user_id !== job.user_id || parent.payload_hash !== job.payload_hash || (repair ? repair.sourceId!==parent.id||!['succeeded','failed'].includes(parent.status) : !parent.approved_at||parent.status!=='succeeded')) throw new Error('APPROVAL_REQUIRED');
  }
  const payload = unseal<ProductionPayload>(job.id, job.payload_encrypted);
  let spec = payload.shots[index];
  if (!spec || !Number.isInteger(index) || index < 0 || job.kind === 'trial' && index !== 0) throw new Error('INVALID_SHOT');
  if(job.kind==='final'&&!(await shotExecutionPlan(job,payload)).generateIndices.includes(index))throw Error('INVALID_SHOT');
  const route=await jobH3Route(job,payload,operation);
  const op = `submit:${index}`, requestKey = `comfy-${job.id}-${index}`;
  const prior = (await getPool().query<{ status: string; response_encrypted: string | null }>('SELECT status,response_encrypted FROM public.production_operations WHERE job_id=$1 AND operation=$2', [job.id,op])).rows[0];
  let submission = prior?.response_encrypted ? unseal<any>(`${job.id}:${op}`, prior.response_encrypted) : null;
  if (!submission && prior?.status === 'started') {
    const saved = await previousMediaRequest(job.user_id, requestKey);
    if (saved?.task_id) submission = { task_id: saved.task_id };
    else throw new Error('PROVIDER_SUBMISSION_UNKNOWN');
  }
  if (prior?.status === 'rejected') throw new Error('PROVIDER_REJECTED');
  if (operation === 'submit' && submission) return submission;
  if (operation !== 'submit' && !submission?.task_id) throw new Error('PROVIDER_TASK_MISSING');
  if (operation === 'submit') {
    spec=await continuitySpec(job,index,spec,payload);
    const claimed = await getPool().query("INSERT INTO public.production_operations(job_id,operation,status) VALUES($1,$2,'started') ON CONFLICT DO NOTHING RETURNING job_id", [job.id,op]);
    if (!claimed.rowCount) throw new Error('PROVIDER_SUBMISSION_UNKNOWN');
  }
  const video = job.kind === 'trial' || job.kind === 'final';
  let requestPath = spec.path;
  if (operation === 'query' && spec.path===WAN_CREATE_PATH) requestPath=WAN_QUERY_PATH+submission.task_id;
  else if (operation === 'query') requestPath = spec.path.startsWith('/v2/') ? '/v2/query/video_generation/' + submission.task_id : '/v1/query/video_generation?task_id=' + submission.task_id;
  if (operation === 'file') {
    const stored = (await getPool().query('SELECT file_id FROM public.ai_media_requests WHERE user_id=$1 AND task_id=$2', [job.user_id,submission.task_id])).rows[0];
    if (!stored?.file_id) throw new Error('PROVIDER_FILE_MISSING');
    requestPath = '/v1/files/retrieve?file_id=' + stored.file_id;
  }
  const execute=spec.path===WAN_CREATE_PATH?executeWan:executeMiniMax;
  const response = route?.executor === 'xiangong-h3'
    ? await cloudH3Operation(job,index,operation,spec,{...payload.creativePacket,executorConfig:route.config})
    : await execute(new Request('http://internal/production', { method: 'POST', body: JSON.stringify({ path: requestPath, method: operation === 'submit' ? 'POST' : 'GET',
    ...(operation === 'submit' ? { body: spec.body, requestKey } : {}), ...(video ? { videoUnit: await productionVideoUnit(job) } : {}) }) }), { id: job.user_id });
  const result = await response.json();
  if (!response.ok) {
    // A started operation is intentionally retained after ambiguous failures.
    const saved=operation==='submit'?await previousMediaRequest(job.user_id,requestKey):null;
    if (operation === 'submit' && (saved?.status==='rejected'||[400,402,403,404].includes(response.status))) await getPool().query("UPDATE public.production_operations SET status='rejected' WHERE job_id=$1 AND operation=$2", [job.id,op]);
    const code=typeof result.code==='string'&&Object.hasOwn(MEDIA_SERVICE_MESSAGES,result.code)?result.code:response.status===402?'QUOTA_EXHAUSTED':'PROVIDER_OPERATION_FAILED';
    await getPool().query("UPDATE public.production_jobs SET error_code=$2 WHERE id=$1 AND status IN ('submitting','running','collecting')",[job.id,code]);
    throw new Error(code);
  }
  if (operation === 'submit') await getPool().query("UPDATE public.production_operations SET status='completed',response_encrypted=$3,updated_at=now() WHERE job_id=$1 AND operation=$2", [job.id,op,seal(`${job.id}:${op}`,result)]);
  return result;
}
