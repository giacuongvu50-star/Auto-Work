import { requireAuth } from '@/lib/api/requireAuth';
import { ownedJob, approveTrial, acknowledgeDelivery, repairFinalShot } from '@/lib/production/jobs/jobs';
import { safeJob, validId } from '@/lib/production/contracts';
import { artifactResponse } from '@/lib/production/delivery/artifacts';
import { boundedJson } from '@/lib/ai/mediaInput';
import { resumeJob } from '@/lib/production/jobs/recovery';
import { ownerReview, retryUnavailableReview } from '@/lib/production/review/review';
import { sharedRateLimitGate } from '@/lib/api/sharedRateLimit';
export const runtime = 'nodejs';
type Params = { params: Promise<{ id: string }> };
export async function GET(req: Request, context: Params) {
  const auth = await requireAuth(req); if ('response' in auth) return auth.response;
  const { id } = await context.params;
  const job = validId(id) ? await ownedJob(auth.user.id,id) : null;
  if (!job) return Response.json({ error: '找不到此任务。' }, { status: 404 });
  if (new URL(req.url).searchParams.get('artifact') === '1') {
    try { return await artifactResponse(job); } catch { return Response.json({ error: '结果暂时不可读取。' }, { status: 503 }); }
  }
  return Response.json({...safeJob(job),review:ownerReview(job)}, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(req: Request, context: Params) {
  const auth = await requireAuth(req); if ('response' in auth) return auth.response;
  const { id } = await context.params;
  if (!validId(id)) return Response.json({ error: '找不到此任务。' }, { status: 404 });
  try {
    const input = await boundedJson(req.body,8192);
    if(input?.action==='review'&&typeof input.sha256==='string'){
      const denied=await sharedRateLimitGate('production-review-retry:'+auth.user.id,3,60_000);if(denied)return denied;
      return Response.json(safeJob(await retryUnavailableReview(auth.user.id,id,input.sha256)),{status:202});
    }
    if(input?.action==='repair-shot')return Response.json(safeJob(await repairFinalShot(auth.user.id,id,input.version,input.index,input.instruction,input.requestKey)),{status:202});
    if (input?.action === 'resume') return Response.json(safeJob(await resumeJob(auth.user.id,id)), {status:202});
    if (input?.action === 'approve' && typeof input.version === 'string') return Response.json(safeJob(await approveTrial(auth.user.id,id,input.version,input.acknowledgeReview===true)), { status: 202 });
    if (input?.action === 'delivered' && typeof input.sha256 === 'string') { await acknowledgeDelivery(auth.user.id,id,input.sha256); return Response.json({ ok: true }); }
    throw new Error();
  } catch(error) { const code=error instanceof Error?error.message:'';return Response.json({ error: code==='TRIAL_ACTION_NOT_ACCEPTABLE'?'动作方向或过程尚未通过核对，请先修正试片。':code==='SHOT_NOT_AVAILABLE'?'其他镜头尚未保存，请先恢复已有任务，完成后再单镜重做。':code==='SHOT_REPAIR_NEWER_VERSION'?'已有更新版本，请刷新后在最新版本上操作。':'任务状态或版本已改变，请读取最新结果后重试。' }, { status: 409 }); }
}
