import { requireAuth } from '@/lib/api/requireAuth';
import { withRequestTenant } from '@/lib/db/workspaceContext';
import { activeProfileId } from '@/lib/db/activeProfile';
import { planTasks } from '@/lib/db/tenantSchema';
import { and, eq } from 'drizzle-orm';
import { getPool } from '@/lib/db/client';
import { preparationView, type Preparation } from '@/lib/production/planning/preparation';
import { safeJob, type ProductionJob } from '@/lib/production/contracts';
import { ownerReview } from '@/lib/production/review/review';
import { h3Availability, h3JobExecutors } from '@/lib/production/providers/h3Routing';
export const runtime='nodejs';
export async function GET(req:Request) {
  const auth=await requireAuth(req);if('response' in auth)return auth.response;
  const taskId=new URL(req.url).searchParams.get('taskId');
  if(!taskId||taskId.length>200)return Response.json({error:'请选择视频任务。'},{status:400});
  const profile=await withRequestTenant(req,auth.user.id,async db=>{
    const id=await activeProfileId(db);
    const [task]=id?await db.select({id:planTasks.id}).from(planTasks).where(and(eq(planTasks.id,taskId),eq(planTasks.profileId,id))).limit(1):[];
    return task?id:null;
  });
  if(!profile)return Response.json({error:'任务不存在或档案已切换。'},{status:404});
  const args=[auth.user.id,profile,taskId];
  const [preps,jobs]=await Promise.all([
    getPool().query<Preparation>('SELECT * FROM public.production_preparations WHERE user_id=$1 AND profile_id=$2 AND task_id=$3 ORDER BY created_at DESC LIMIT 1',args),
    getPool().query<ProductionJob>("SELECT * FROM public.production_jobs WHERE user_id=$1 AND profile_id=$2 AND task_id=$3 AND kind IN ('trial','final') ORDER BY created_at DESC LIMIT 30",args),
  ]);
  const progressOnly=new URL(req.url).searchParams.get('progressOnly')==='1';
  const [routing,executors]=await Promise.all([progressOnly?Promise.resolve(undefined):h3Availability(),h3JobExecutors(jobs.rows.map(j=>j.id))]);
  const enabled=!!routing?.nextExecutor;
  return Response.json({enabled,routing,preparation:preps.rows[0]?preparationView(preps.rows[0]):null,jobs:jobs.rows.map(j=>({...safeJob(j),executor:executors.get(j.id),parentId:j.parent_id,review:ownerReview(j)}))},{headers:{'Cache-Control':'no-store'}});
}
