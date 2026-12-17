import { randomUUID } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { inspect } from '../providers/client';
import { ownedJob } from './jobs';
import { WORKFLOW_VERSION } from '../config';
/** Resume known work. An unresolved provider POST is not permission for another POST. */
export async function resumeJob(userId: string, id: string) {
  const job = await ownedJob(userId,id);
  if (!job || job.workflow_version !== WORKFLOW_VERSION || !['failed','uncertain'].includes(job.status)) throw new Error('JOB_NOT_RESUMABLE');
  const current = await inspect(job.prompt_id);
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    const locked = await db.query("SELECT error_code FROM public.production_jobs WHERE id=$1 AND user_id=$2 AND prompt_id=$3 AND status IN ('failed','uncertain') FOR UPDATE", [id,userId,job.prompt_id]);
    if (!locked.rowCount) throw new Error('JOB_CHANGED');
    let status: string, promptId = job.prompt_id;
    if (current.state === 'running') status = 'running';
    else if (current.state === 'history' && current.entry.status?.completed && current.entry.status.status_str !== 'error') status = 'collecting';
    else {
      // Only definitive billing or model rejections with durable proof of non-acceptance may retry.
      // Keep completed operations and frozen shot inputs, so accepted work is reused.
      if (['WAN_PROVIDER_BALANCE','MEDIA_PROVIDER_BALANCE','MEDIA_PROVIDER_PAYMENT','MEDIA_PROVIDER_MODEL'].includes(locked.rows[0].error_code)) {
        await db.query(`DELETE FROM public.production_operations o
          WHERE o.job_id=$1 AND o.operation ~ '^submit:[0-9]+$' AND o.status='rejected'
          AND o.response_encrypted IS NULL AND EXISTS (
            SELECT 1 FROM public.ai_media_requests m WHERE m.user_id=$2
            AND m.request_key=('comfy-'||$1||'-'||split_part(o.operation,':',2))
            AND m.status='rejected' AND m.task_id IS NULL
          )`, [id,userId]);
      }
      const unresolved = await db.query(`SELECT 1 FROM public.production_operations o
        WHERE o.job_id=$1 AND (o.status='rejected' OR (o.status='started' AND NOT EXISTS(
          SELECT 1 FROM public.ai_media_requests m WHERE m.user_id=$2 AND m.request_key=('comfy-'||$1||'-'||split_part(o.operation,':',2)) AND m.task_id IS NOT NULL
        ))) LIMIT 1`, [id,userId]);
      if (unresolved.rowCount) throw new Error('PROVIDER_OUTCOME_UNRESOLVED');
      status = 'queued'; promptId = randomUUID();
    }
    if (status === 'collecting' && ['EDIT_INCOMPLETE','EDIT_MATERIAL_MISSING'].includes(locked.rows[0].error_code)) {
      // Explicit resume permits a fresh analysis after a failed attempt. A saved cut plan is reused.
      await db.query("DELETE FROM public.production_operations WHERE job_id=$1 AND operation='editorial-v1' AND status='started'",[id]);
    }
    const updated = await db.query(`UPDATE public.production_jobs SET status=$4,prompt_id=$5,error_code=NULL,lease_owner=NULL,lease_until=NULL,next_check_at=now(),updated_at=now()
      WHERE id=$1 AND user_id=$2 AND prompt_id=$3 AND status IN ('failed','uncertain') RETURNING id`, [id,userId,job.prompt_id,status,promptId]);
    if (!updated.rowCount) throw new Error('JOB_CHANGED');
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  finally { db.release(); }
  return (await ownedJob(userId,id))!;
}
