import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { getPool } from '@/lib/db/client';
import { comfyRequest } from '../providers/client';
import { jobToken, storageRoot, UUID } from '../config';
/** Deletion retries persist even when ComfyUI is offline. Never enumerate another storage directory. */
export async function cleanupDeletedJob() {
  const row = (await getPool().query<{job_id:string;prompt_id:string}>('SELECT job_id,prompt_id FROM public.production_cleanup ORDER BY created_at LIMIT 1')).rows[0];
  if (!row || !UUID.test(row.job_id) || !UUID.test(row.prompt_id)) return;
  for (const extension of ['png','mp4']) await unlink(path.join(storageRoot(), row.job_id+'.'+extension)).catch((e:NodeJS.ErrnoException)=>{ if(e.code !== 'ENOENT') throw e; });
  for(let index=0;index<12;index++)await unlink(path.join(storageRoot(),`${row.job_id}-shot-${index}.mp4`)).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='ENOENT')throw e;});
  await comfyRequest('/gravity/artifacts/'+row.job_id,{method:'DELETE',headers:{Authorization:'Bearer '+jobToken(row.job_id)}});
  await comfyRequest('/history',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({delete:[row.prompt_id]})});
  await getPool().query('DELETE FROM public.production_cleanup WHERE job_id=$1',[row.job_id]);
}
