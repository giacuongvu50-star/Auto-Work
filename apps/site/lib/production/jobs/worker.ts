import { MEDIA_SERVICE_MESSAGES } from '../../../../../packages/core/src/providers/mediaServiceErrors';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { getPool } from '@/lib/db/client';
import { editProductionFinal } from '../delivery/editorial';
import { comfyRequest, inspect, submit } from '../providers/client';
import { storageRoot } from '../config';
import type { ProductionJob, ProductionResult } from '../contracts';

/** A lease protects collection. Submission is additionally guarded by a permanent state transition. */
export async function workerTick(workerId: string) {
  const db = getPool();
  await db.query("INSERT INTO public.production_workers(id,state) VALUES($1,'online') ON CONFLICT(id) DO UPDATE SET last_seen_at=now(),state='online'", [workerId]);
  const job = (await db.query<ProductionJob>(`WITH candidate AS (
    SELECT id FROM public.production_jobs WHERE status IN ('queued','submitting','running','collecting')
      AND next_check_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE public.production_jobs j SET lease_owner=$1,lease_until=now()+interval '90 seconds'
    FROM candidate c WHERE j.id=c.id RETURNING j.*`, [workerId])).rows[0];
  if (!job) return false;
  const heartbeat = setInterval(() => {
    void db.query("UPDATE public.production_jobs SET lease_until=now()+interval '90 seconds' WHERE id=$1 AND lease_owner=$2", [job.id,workerId]).catch(()=>{});
    void db.query('UPDATE public.production_workers SET last_seen_at=now() WHERE id=$1',[workerId]).catch(()=>{});
  }, 8000);
  const update = async (status: string, error: string | null = null) => {
    const updated = await db.query(`UPDATE public.production_jobs SET status=$3,error_code=$4,updated_at=now(),
      next_check_at=now()+interval '5 seconds',lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2`, [job.id,workerId,status,error]);
    return !!updated.rowCount;
  };
  try {
    if (job.status === 'queued') {
      // Offline executors are a waiting condition, not an ambiguous submission.
      try { await comfyRequest('/system_stats'); } catch { await update('queued', 'EXECUTOR_UNAVAILABLE'); return true; }
      // Commit this before the HTTP request. A crashed submitter can never submit this job again.
      await db.query("UPDATE public.production_jobs SET status='submitting',updated_at=now() WHERE id=$1 AND lease_owner=$2", [job.id,workerId]);
      try { await submit(job.id, job.prompt_id, job.kind); await update('running'); }
      catch (e) { await update(e instanceof Error && e.message === 'COMFY_GRAPH_REJECTED' ? 'failed' : 'submitting', e instanceof Error && e.message === 'COMFY_GRAPH_REJECTED' ? 'GRAPH_REJECTED' : 'SUBMISSION_RECONCILING'); }
      return true;
    }
    const found = await inspect(job.prompt_id);
    if (found.state === 'running') { await update('running'); return true; }
    if (found.state === 'missing') {
      // History may be lost after a Comfy restart. Never turn absence into permission to resubmit.
      const overdue = Date.now() - new Date(job.created_at).getTime() > 120_000;
      await update(overdue ? 'uncertain' : job.status, overdue ? 'EXECUTION_NOT_FOUND' : 'SUBMISSION_RECONCILING'); return true;
    }
    if (found.entry.status?.status_str === 'error') {
      const latest=(await db.query<{error_code:string|null}>('SELECT error_code FROM public.production_jobs WHERE id=$1',[job.id])).rows[0]?.error_code;
      await update('failed',latest&&Object.hasOwn(MEDIA_SERVICE_MESSAGES,latest)?latest:'WORKFLOW_FAILED'); return true;
    }
    if (!found.entry.status?.completed) { await update('running'); return true; }
    await db.query("UPDATE public.production_jobs SET status='collecting' WHERE id=$1 AND lease_owner=$2", [job.id,workerId]);
    const outputs = Object.values(found.entry.outputs ?? {}) as Array<{ gravity_result?: ProductionResult[] }>;
    const results = outputs.flatMap(o => o.gravity_result ?? []);
    if (results.length !== 1) { await update('failed', 'INVALID_DELIVERY'); return true; }
    const result = results[0], artifact = result.artifact;
    if (!artifact || !new RegExp(`^${job.id}\\.(png|mp4)$`).test(artifact.filename) || !/^[0-9a-f]{64}$/.test(artifact.sha256)
      || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 1 || artifact.bytes > 512 * 1024 * 1024
      || artifact.mime !== (job.kind === 'diagnostic' || job.kind === 'image' ? 'image/png' : 'video/mp4')
      || !Array.isArray(result.taskIds) || result.taskIds.length > 12 || (job.kind === 'trial' || job.kind === 'final') && !result.taskIds.length || result.taskIds.some(id => !/^[A-Za-z0-9_-]{1,200}$/.test(id))) {
      await update('failed', 'INVALID_DELIVERY'); return true;
    }
    const response = await comfyRequest('/view?' + new URLSearchParams({ filename: artifact.filename, subfolder: 'gravity', type: 'output' }), {}, 90_000);
    if (!response.body) throw new Error('EMPTY_ARTIFACT');
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > artifact.bytes) throw new Error('ARTIFACT_TOO_LARGE'); chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (size !== artifact.bytes || createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) throw new Error('ARTIFACT_HASH_MISMATCH');
    const root = storageRoot(); await mkdir(root, { recursive: true, mode: 0o700 });
    const target = path.join(root, artifact.filename), temp = target + '.' + randomUUID() + '.partial';
    let delivery = artifact;
    try {
      await writeFile(temp, bytes, { mode: 0o600 });
      if (job.kind === 'final') {
        try { delivery = await editProductionFinal(job,temp,artifact); }
        catch (error) {
          const code = error instanceof Error && error.message === 'EDIT_MATERIAL_MISSING' ? 'EDIT_MATERIAL_MISSING' : 'EDIT_INCOMPLETE';
          await update('failed',code);
          return true;
        }
      }
      // Lock across the rename: a collector whose lease expired must not overwrite a newer result.
      const connection = await db.connect();
      try {
        await connection.query('BEGIN');
        const owned = await connection.query('SELECT id FROM public.production_jobs WHERE id=$1 AND lease_owner=$2 FOR UPDATE',[job.id,workerId]);
        if (owned.rowCount) {
          const delivered:ProductionResult = {artifact:{filename:delivery.filename,sha256:delivery.sha256,bytes:delivery.bytes,mime:delivery.mime,
            ...(typeof delivery.duration === 'number' ? {duration:delivery.duration} : {}),
            ...(typeof delivery.audio === 'boolean' ? {audio:delivery.audio} : {})},taskIds:result.taskIds};
          await rename(temp,target);
          await connection.query("UPDATE public.production_jobs SET status='succeeded',error_code=NULL,result=$2,updated_at=now(),lease_owner=NULL,lease_until=NULL WHERE id=$1",[job.id,JSON.stringify(delivered)]);
        }
        await connection.query('COMMIT');
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally { connection.release(); }
    } finally { await unlink(temp).catch(()=>{}); }
  } catch { await update(job.status === 'queued' ? 'submitting' : job.status, 'EXECUTOR_UNAVAILABLE'); }
  finally { clearInterval(heartbeat); }
  return true;
}
