import { workerTick } from '../apps/site/lib/production/jobs/worker';
import { runMigrations } from '../apps/site/lib/db/migrate';
import { createDiagnostic } from '../apps/site/lib/production/jobs/jobs';
import { getPool } from '../apps/site/lib/db/client';
import { randomUUID } from 'node:crypto';
import { cleanupDeletedJob } from '../apps/site/lib/production/jobs/cleanup';
import { connectionStatus } from '../apps/site/lib/production/providers/client';
import { jobToken } from '../apps/site/lib/production/config';
import { reviewTick } from '../apps/site/lib/production/review/review';
async function main() {
  if (process.argv.includes('--migrate')) { await runMigrations(); return; }
  if (process.argv.includes('--diagnostic')) { console.log('Diagnostic queued:', await createDiagnostic()); return; }
  if (process.argv.includes('--broker-check')) {
    const job=(await getPool().query("SELECT id FROM public.production_jobs WHERE kind='diagnostic' ORDER BY created_at DESC LIMIT 1")).rows[0];
    if(!job)throw new Error('Run a diagnostic first');
    const base=new URL(process.env.GRAVITY_COMFY_BROKER_URL ?? 'http://127.0.0.1:3000');
    if(base.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(base.hostname))throw new Error('Invalid broker address');
    const response=await fetch(base.origin+'/api/internal/production/'+job.id,{headers:{Authorization:'Bearer '+jobToken(job.id)},redirect:'error',signal:AbortSignal.timeout(15000)});
    // A diagnostic deliberately has no paid media plan: authenticated-but-unavailable is expected.
    if(response.status!==409)throw new Error('Broker authentication check failed');
    console.log('Private broker authentication verified; no model request submitted.');return;
  }
  if (process.argv.includes('--status')) {
    console.log(JSON.stringify({executor:await connectionStatus(), workerOnline:!!(await getPool().query("SELECT 1 FROM public.production_workers WHERE last_seen_at>now()-interval '20 seconds' LIMIT 1")).rowCount}));
    console.log(JSON.stringify((await getPool().query('SELECT id,kind,status,error_code FROM public.production_jobs ORDER BY created_at DESC LIMIT 6')).rows)); return;
  }
  const id = randomUUID(); let stopped = false;
  process.on('SIGINT', () => { stopped = true; }); process.on('SIGTERM', () => { stopped = true; });
  console.log('Gravity production worker started');
  let cycles=0;
  let reviewing:Promise<unknown>|null=null;
  while (!stopped) {
    try { await workerTick(id); } catch { console.error('Production worker unavailable; retrying connection.'); }
    // Analysis can take minutes; keep generation leases, polling and the worker heartbeat moving.
    if(!reviewing)reviewing=reviewTick().catch(()=>{console.error('Production review unavailable.');}).finally(()=>{reviewing=null;});
    if (++cycles % 15 === 0) try { await cleanupDeletedJob(); } catch { console.error('Production artifact cleanup deferred.'); }
    if (process.argv.includes('--once')) break;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  await reviewing;
  await getPool().query("UPDATE public.production_workers SET state='stopped',last_seen_at=now()-interval '1 minute' WHERE id=$1", [id]);
}
main().catch(() => { console.error('Production worker could not start. Check configuration and migrations.'); process.exitCode = 1; }).finally(async () => { const { resetPool } = await import('../apps/site/lib/db/client'); await resetPool(); });
