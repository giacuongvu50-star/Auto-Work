import { requireAuth } from '@/lib/api/requireAuth';
import { sharedRateLimitGate } from '@/lib/api/sharedRateLimit';
import { boundedJson } from '@/lib/ai/mediaInput';
import { withRequestTenant } from '@/lib/db/workspaceContext';
import { activeProfileId } from '@/lib/db/activeProfile';
import { planTasks } from '@/lib/db/tenantSchema';
import { and, eq } from 'drizzle-orm';
import { createMediaJob } from '@/lib/production/jobs/jobs';
import { parsePayload, safeJob, validId } from '@/lib/production/contracts';
import { ownedPreparation, currentPreparedPayload } from '@/lib/production/planning/preparation';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  const auth = await requireAuth(req); if ('response' in auth) return auth.response;
  const limited = await sharedRateLimitGate('production:' + auth.user.id, 10, 60_000); if (limited) return limited;
  try {
    const input = await boundedJson(req.body,45*1024*1024);
    if (!input || !['image','trial'].includes(input.kind) || typeof input.taskId !== 'string' || input.taskId.length > 200 || typeof input.requestKey !== 'string' || !/^[A-Za-z0-9:_-]{1,200}$/.test(input.requestKey) || input.previousTrialId !== undefined && !validId(input.previousTrialId)) throw new Error();
    return await withRequestTenant(req, auth.user.id, async db => {
      const profileId = await activeProfileId(db);
      const [task] = profileId ? await db.select().from(planTasks).where(and(eq(planTasks.id,input.taskId),eq(planTasks.profileId,profileId))).limit(1) : [];
      if (!task || !profileId) return Response.json({ error: '任务不存在或档案已切换。' }, { status: 404 });
      const prepared=input.kind==='trial'&&validId(input.preparationId)?await ownedPreparation(auth.user.id,input.preparationId):null;
      if(input.kind==='trial'&&(!prepared||prepared.profile_id!==profileId||prepared.task_id!==task.id))throw Error('PREPARATION_REQUIRED');
      // Video jobs are compiled from a server-owned checked script, never client-supplied shot prompts.
      const payload=prepared?await currentPreparedPayload(prepared,input.version):parsePayload('image',input.payload);
      const job = await createMediaJob({ userId: auth.user.id, profileId, taskId: task.id, requestKey: input.requestKey, kind: input.kind, payload, previousTrialId: input.previousTrialId, preparationId:prepared?.id });
      return Response.json(safeJob(job), { status: 202, headers: { 'Cache-Control': 'no-store' } });
    });
  } catch { return Response.json({ error: '暂时无法创建制作任务，请检查资料、任务版本与服务配置。' }, { status: 409 }); }
}
