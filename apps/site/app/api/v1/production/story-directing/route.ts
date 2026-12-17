import { draftProductionDirecting, parseProductionDirecting } from '@gravity/core';
import { requireAuth } from '@/lib/api/requireAuth';
import { sharedRateLimitGate } from '@/lib/api/sharedRateLimit';
import { boundedJson } from '@/lib/ai/mediaInput';
import { withRequestTenant } from '@/lib/db/workspaceContext';
import { activeProfileId } from '@/lib/db/activeProfile';
import { planTasks } from '@/lib/db/tenantSchema';
import { and, eq } from 'drizzle-orm';
import { productionTextProvider } from '@/lib/production/providers/gravityText';

export async function POST(req:Request){
  const auth=await requireAuth(req);
  if('response' in auth)return auth.response;
  const limited=await sharedRateLimitGate('story-directing:'+auth.user.id,3,60000);
  if(limited)return limited;
  try {
    const {taskId,intent,plan}=await boundedJson(req.body,120000);
    if(typeof taskId!=='string'||!taskId||taskId.length>200)return Response.json({error:'请选择视频任务'},{status:400});
    const owned=await withRequestTenant(req,auth.user.id,async db=>{
      const profile=await activeProfileId(db);
      if(!profile)return false;
      const [task]=await db.select({id:planTasks.id}).from(planTasks).where(and(eq(planTasks.id,taskId),eq(planTasks.profileId,profile))).limit(1);
      return !!task;
    });
    if(!owned)return Response.json({error:'任务不存在或档案已切换'},{status:404});
    const token=req.headers.get('authorization')?.replace(/^Bearer /,'');
    if(!token)return Response.json({error:'请重新登录。'},{status:401});
    const result=await draftProductionDirecting(productionTextProvider(req,token),intent,parseProductionDirecting(plan),AbortSignal.timeout(150000));
    return Response.json(result,{headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({error:'Gravity 未完成人物与剧本草稿，请检查输入或稍后重试。'},{status:422});}
}
