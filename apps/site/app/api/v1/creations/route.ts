import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { isDefaultCreationTitle, CHANNEL_SELECTABLE_FORMATS, creationScope, type Channel, type ContentFormat } from '@gravity/core';
import { withRequestTenant } from '@/lib/db/workspaceContext';
import { requireAuth } from '@/lib/api/requireAuth';
import { readJson, jsonError } from '@/lib/api/helpers';
import { activeProfileId } from '@/lib/db/activeProfile';
import { planTasks } from '@/lib/db/tenantSchema';
export const runtime = 'nodejs';
export async function GET(req: Request) {
 const auth=await requireAuth(req); if ('response' in auth) return auth.response;
 return withRequestTenant(req,auth.user.id,async db=>{
  const profileId=await activeProfileId(db);
  const tasks=profileId?await db.select().from(planTasks).where(and(eq(planTasks.profileId,profileId),eq(planTasks.planId,creationScope(profileId)))):[];
  return Response.json({tasks});
 });
}
export async function POST(req: Request) {
 const auth=await requireAuth(req); if ('response' in auth) return auth.response;
 const input=await readJson(req);
 if (!input || typeof input.profileId!=='string' || typeof input.topic!=='string' || !input.topic.trim() || input.topic.length>300 || typeof input.goal!=='string' || input.goal.length>4000 || !CHANNEL_SELECTABLE_FORMATS[input.channel as Channel]?.includes(input.format as ContentFormat)) return jsonError('请填写作品主题和创作形式');
 const topic=input.topic.trim(), goal=input.goal;
 return withRequestTenant(req,auth.user.id,async db=>{
  const profileId=await activeProfileId(db); if(!profileId||profileId!==input.profileId)return jsonError('工作空间已切换，请重新打开创作工具',409);
  const task={id:`creation_${randomUUID()}`,profileId,planId:creationScope(profileId),date:'',channel:input.channel as Channel,format:input.format as ContentFormat,topic,goal,status:'todo' as const};
  await db.insert(planTasks).values(task);
  return Response.json({task});
 });
}

export async function PATCH(req:Request) {
 const auth=await requireAuth(req);if('response' in auth)return auth.response;
 const input=await readJson(req);
 if(!input||typeof input.profileId!=='string'||typeof input.id!=='string'||typeof input.title!=='string'||!input.title.trim()||input.title.length>100||input.onlyIfUntitled!==undefined&&typeof input.onlyIfUntitled!=='boolean')return jsonError('作品名称请填写 1–100 个字');
 const id=input.id,title=input.title.trim(),onlyIfUntitled=input.onlyIfUntitled===true;
 return withRequestTenant(req,auth.user.id,async db=>{
  const profileId=await activeProfileId(db);if(!profileId||profileId!==input.profileId)return jsonError('工作空间已切换',409);
  const scope=and(eq(planTasks.id,id),eq(planTasks.profileId,profileId),eq(planTasks.planId,creationScope(profileId)));
  const [task]=await db.select().from(planTasks).where(scope).limit(1);
  if(!task)return jsonError('作品不存在',404);
  if(onlyIfUntitled&&!isDefaultCreationTitle(task.topic))return Response.json({task});
  if(task.status==='generating')return jsonError('请等待当前内容生成完成后再改名',409);
  const [updated]=await db.update(planTasks).set({topic:title}).where(and(scope,eq(planTasks.topic,task.topic),eq(planTasks.status,task.status))).returning();
  if(!updated)return jsonError('作品已更新，请重新读取后改名',409);
  return Response.json({task:updated});
 });
}

export async function DELETE(req: Request) {
 const auth = await requireAuth(req);
 if ('response' in auth) return auth.response;
 const input = await readJson(req);
 const rawIds = Array.isArray(input?.ids)
   ? input.ids
   : typeof input?.id === 'string'
     ? [input.id]
     : [];
 const ids = Array.from(
   new Set(rawIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)),
 ).slice(0, 100);
 if (!input || typeof input.profileId !== 'string' || !ids.length) {
   return jsonError('请选择要删除的独立创作');
 }
 return withRequestTenant(req, auth.user.id, async db => {
   const profileId = await activeProfileId(db);
   if (!profileId || profileId !== input.profileId) {
     return jsonError('工作空间已切换', 409);
   }
   const deleted = await db
     .delete(planTasks)
     .where(
       and(
         eq(planTasks.profileId, profileId),
         eq(planTasks.planId, creationScope(profileId)),
         inArray(planTasks.id, ids),
         ne(planTasks.status, 'generating'),
       ),
     )
     .returning({ id: planTasks.id });
   return Response.json({ deleted: deleted.length });
 });
}
