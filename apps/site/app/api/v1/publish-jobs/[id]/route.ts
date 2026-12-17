import { assertScheduleEditable, validatePublishTime } from '@gravity/core';
import { adapterRecovery, samePublishedWork } from '@gravity/core';
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq } from "drizzle-orm";
import { activeProfileId } from "@/lib/db/activeProfile";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { publishJobs, publishRecords, planTasks } from "@/lib/db/tenantSchema";
import type { PublishJob } from "@gravity/core";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** 更新 job 状态/时间/错误(对应 updatePublishJobStatus,客户端主进程调度器调用) */
export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const patch = body as Partial<PublishJob> | undefined;
  if (!patch) return jsonError("请求体不合法");

  return withRequestTenant(req, auth.user.id, async (database) => database.transaction(async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("请先选择档案", 409);
    const [existing] = await db.select().from(publishJobs).where(and(eq(publishJobs.id, id), eq(publishJobs.profileId, profileId))).for("update");
    if (!existing) return jsonError("任务不存在", 404);
    if (existing.payload.extension) return jsonError("插件任务只能通过专用接口推进，不能重新入队", 409);
    if (body.schedule !== undefined) {
      const at = (body.schedule as {at?:unknown})?.at;
      try { assertScheduleEditable(existing as PublishJob); if(at!==null){if(at===undefined)throw new Error('请选择发布时间');validatePublishTime(at);} }
      catch(error){return jsonError(error instanceof Error?error.message:'排期无效',409);}
      if(at===null)await db.delete(publishJobs).where(eq(publishJobs.id,id));
      else await db.update(publishJobs).set({scheduledAt:at as number,lastError:null}).where(eq(publishJobs.id,id));
      return NextResponse.json({ok:true,scheduleUpdated:true});
    }
    if(patch.status==='uploading' && (existing.status!=='queued'||existing.scheduledAt>Date.now()))return jsonError('排期已变化，请等待下一轮调度',409);
    if (body.recovery !== undefined) {
      const [task] = await db.select().from(planTasks).where(and(eq(planTasks.id, existing.taskId), eq(planTasks.profileId, profileId))).for("update");
      if (!task) return jsonError("当前工作空间中没有该任务", 404);
      const recovery = body.recovery as {outcome?:string;confirmed?:boolean;url?:string};
      const [linked] = existing.publishRecordId ? await db.select().from(publishRecords).where(and(eq(publishRecords.id,existing.publishRecordId),eq(publishRecords.profileId,profileId))) : [];
      if (existing.status === 'published' && recovery?.confirmed === true && recovery.outcome === 'published' && linked && linked.taskId === existing.taskId && linked.channel === existing.channel && !linked.deletedAt && samePublishedWork(existing.channel,linked.url,recovery.url)) return NextResponse.json({ok:true});
      let decision;
      try { decision = adapterRecovery(existing, recovery); } catch(error) {return jsonError(error instanceof Error?error.message:'核对参数无效',409);}
      if (decision.outcome === 'not_published') {
        if (task.status === 'skipped') return jsonError('任务已跳过，请先在日历恢复任务',409);
        const records = await db.select().from(publishRecords).where(and(eq(publishRecords.taskId,existing.taskId),eq(publishRecords.profileId,profileId)));
        if(records.some(r=>!r.deletedAt))return jsonError('已有发布记录，请核对作品链接，不能直接重新发布',409);
        await db.update(publishJobs).set({status:'queued',lastError:null,startedAt:null,finishedAt:null,scheduledAt:Date.now()}).where(eq(publishJobs.id,id));
      } else {
        const record = decision.record;
        const records = await db.select().from(publishRecords).where(and(eq(publishRecords.taskId,existing.taskId),eq(publishRecords.profileId,profileId)));
        const previous = records.find(r=>!r.deletedAt && samePublishedWork(record.channel,r.url,record.url) && r.channel===record.channel && r.accountId===record.accountId);
        if (!previous) await db.insert(publishRecords).values({...record,profileId});
        await db.update(publishJobs).set({status:'published',publishRecordId:previous?.id??record.id,finishedAt:Date.now(),lastError:null}).where(eq(publishJobs.id,id));
        if (task.status !== 'skipped') await db.update(planTasks).set({status:'published'}).where(and(eq(planTasks.id,existing.taskId),eq(planTasks.profileId,profileId)));
      }
      return NextResponse.json({ok:true});
    }
    if (patch.status && patch.status !== existing.status && ['waiting_user_action','published'].includes(existing.status)) return jsonError('请通过发布核对入口处理，不能直接改变该任务状态',409);
    if (patch.status === "queued" || patch.status === "uploading") {
      const [task] = await db.select().from(planTasks).where(and(eq(planTasks.id, existing.taskId), eq(planTasks.profileId, profileId)));
      if (!task) return jsonError("当前工作空间中没有该任务", 404);
      if (task.status === "skipped") return jsonError("任务已跳过，请先在日历恢复任务", 409);
    }
    const set: Partial<typeof publishJobs.$inferInsert> = {};
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.startedAt !== undefined) set.startedAt = patch.startedAt;
    if (patch.finishedAt !== undefined) set.finishedAt = patch.finishedAt;
    if (patch.attemptCount !== undefined) set.attemptCount = patch.attemptCount;
    if (patch.lastError !== undefined) set.lastError = patch.lastError;
    // scheduledAt:调度器改期用(超频推次日 9 点、失败 5 分钟后重试)。
    // 不接的话 API 模式下改期静默丢失,job 会被立刻重捞、无限重试(评审 #180)
    // 类型守卫:scheduledAt 来自客户端,NaN / 字符串 / null 落库会让调度器再也捞不出这条 job
  if (typeof patch.scheduledAt === "number" && Number.isFinite(patch.scheduledAt)) {
    set.scheduledAt = patch.scheduledAt;
  }
    if (patch.publishRecordId !== undefined) {
      if (patch.publishRecordId !== null) {
        const [record] = await db.select().from(publishRecords).where(and(eq(publishRecords.id, patch.publishRecordId), eq(publishRecords.profileId, profileId), eq(publishRecords.taskId, existing.taskId), eq(publishRecords.channel, existing.channel)));
        if (!record) return jsonError("作品不属于当前工作空间或发布任务", 409);
      }
      set.publishRecordId = patch.publishRecordId;
    }
    if (Object.keys(set).length === 0) return NextResponse.json({ ok: true });

    await db.update(publishJobs).set(set).where(and(eq(publishJobs.id, id), eq(publishJobs.profileId, profileId)));
    return NextResponse.json({ ok: true });
  }));
}

/** 删除未在执行中的队列任务；平台作品和发布记录不受影响。 */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("请先选择档案", 409);
    const [existing] = await db
      .select({ status: publishJobs.status })
      .from(publishJobs)
      .where(and(eq(publishJobs.id, id), eq(publishJobs.profileId, profileId)));
    if (!existing) return jsonError("任务不存在", 404);
    if (existing.status === "uploading" || existing.status === "platform_reviewing") {
      return jsonError("任务正在发布或平台审核中，暂时不能删除", 409);
    }
    await db
      .delete(publishJobs)
      .where(and(eq(publishJobs.id, id), eq(publishJobs.profileId, profileId)));
    return NextResponse.json({ ok: true });
  });
}
