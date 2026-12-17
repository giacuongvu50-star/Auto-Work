import {productionTextProvider} from '@/lib/production/providers/gravityText';
import {renderArtReference} from '@/lib/production/planning/artReference';
import { requireAuth } from '@/lib/api/requireAuth';
import { sharedRateLimitGate } from '@/lib/api/sharedRateLimit';
import { boundedJson } from '@/lib/ai/mediaInput';
import { executeVideoAnalysis } from '@/lib/ai/executeVideoAnalysis';
import { withRequestTenant } from '@/lib/db/workspaceContext';
import { activeProfileId } from '@/lib/db/activeProfile';
import { planTasks } from '@/lib/db/tenantSchema';
import { and, eq } from 'drizzle-orm';
import { prepareProduction, preparationView } from '@/lib/production/planning/preparation';
import { cloudH3Config } from '@/lib/production/providers/cloudH3';
import { after } from 'next/server';
export const runtime='nodejs';
export const maxDuration=600;
export async function POST(req:Request) {
  const auth=await requireAuth(req);if('response' in auth)return auth.response;
  const denied=await sharedRateLimitGate('production-prepare:'+auth.user.id,3,60_000);if(denied)return denied;
  try {
    const input=await boundedJson(req.body,10_100_000);
    if(!input||typeof input.taskId!=='string'||input.taskId.length>200||typeof input.requestKey!=='string'||!/^[A-Za-z0-9:_-]{1,200}$/.test(input.requestKey))throw Error('INVALID_INPUT');
    if(input.executor!==undefined&&input.executor!=='xiangong-h3'&&input.executor!=='h3-auto')throw Error('EXECUTOR_NOT_READY');
    const executorConfig=input.executor==='xiangong-h3'?await cloudH3Config():undefined;
    if(input.referenceId!==undefined&&(typeof input.referenceId!=='string'||input.referenceId.length>200))throw Error('INVALID_REFERENCE');
    // Release the tenant transaction before waiting on model calls.
    const profileId=await withRequestTenant(req,auth.user.id,async db=>{
      const profile=await activeProfileId(db);
      const [task]=profile?await db.select({id:planTasks.id}).from(planTasks).where(and(eq(planTasks.id,input.taskId),eq(planTasks.profileId,profile))).limit(1):[];
      return task?profile:null;
    });
    if(!profileId)return Response.json({error:'任务不存在或档案已切换。'},{status:404});
    const token=req.headers.get('authorization')?.replace(/^Bearer /,'');
    if(!token)return Response.json({error:'请重新登录。'},{status:401});
    // Return the durable ID before slow model calls. A proxy disconnect must not cancel planning.
    const workSignal=AbortSignal.timeout(600_000);
    const provider=productionTextProvider(req,token);
    const row=await prepareProduction({userId:auth.user.id,profileId,taskId:input.taskId,requestKey:input.requestKey,revisionOf:input.revisionOf,scope:input.scope==='screenplay'||input.scope==='storyboard'?input.scope:undefined,brief:input.brief,sourceNotes:input.sourceNotes,inspirationOnly:input.inspirationOnly===true,identityImage:input.identityImage,referenceVideo:input.referenceVideo,executor:input.executor,executorConfig,referenceId:input.referenceId},
      {provider,renderArt:renderArtReference,signal:workSignal,schedule:after,analyze:async(media)=>{
        const response=await executeVideoAnalysis(new Request(new URL('/api/v1/proxy/video-analysis',req.url),{method:'POST',signal:workSignal,headers:{'content-type':'application/json'},body:JSON.stringify({operation:'production-analyze',videos:[media.data],duration:media.duration,hasAudio:media.hasAudio,sourceRegion:media.sourceRegion})}),auth.user.id);
        if(!response.ok)throw Error('REFERENCE_ANALYSIS_FAILED');
        return (await response.json()).result;
      }});
    return Response.json(preparationView(row),{status:row.status==='ready'?200:202,headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({error:'暂时无法整理制作资料，请核对任务和创作要求。'},{status:409});}
}
