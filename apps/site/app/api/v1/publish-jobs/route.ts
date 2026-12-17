import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { validatePublishTime, validatePublishPayload } from '@gravity/core';
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { desc, eq, inArray, and } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { guardCreate, withCreationQuota } from "@/lib/billing/entitlements";
import { profiles, mediaAccounts, planTasks, publishJobs, publishRecords } from "@/lib/db/tenantSchema";
import type {
  Channel,
  PublishJob,
  PublishJobInput,
  PublishJobPayload,
  PublishJobStatusName,
} from "@gravity/core";

export const runtime = "nodejs";

/**
 * 列出当前档案的发布 jobs。
 * Query: `?statuses=queued,uploading` 多选过滤。
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const statusesParam = new URL(req.url).searchParams.get("statuses");
  const statuses = statusesParam
    ? (statusesParam.split(",").filter(Boolean) as PublishJobStatusName[])
    : null;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ jobs: [] });
    // join 发布记录:**台账要能显示「查看作品」与「这条记录还在不在」**。job 自己只有
    // `publishRecordId`,渲染层原先只能拿会话里收到的事件临时拼 URL,刷新即丢
    // —— 历史成功行没有链接,「检查/核对链接」也无从落脚(见 docs/41 §6)。
    const base = db
      .select({ job: publishJobs, recordUrl: publishRecords.url, recordDeletedAt: publishRecords.deletedAt })
      .from(publishJobs)
      .leftJoin(publishRecords, and(eq(publishRecords.id, publishJobs.publishRecordId), eq(publishRecords.profileId, publishJobs.profileId), eq(publishRecords.taskId, publishJobs.taskId), eq(publishRecords.channel, publishJobs.channel)));
    const rows = statuses && statuses.length > 0
      ? await base
          .where(and(eq(publishJobs.profileId, profileId), inArray(publishJobs.status, statuses)))
          .orderBy(desc(publishJobs.scheduledAt))
      : await base
          .where(eq(publishJobs.profileId, profileId))
          .orderBy(desc(publishJobs.scheduledAt));
    return NextResponse.json({
      jobs: rows.map(({ job, recordUrl, recordDeletedAt }) =>
        recordUrl ? { ...job, record: { url: recordUrl, deletedAt: recordDeletedAt } } : job,
      ),
    });
  });
}

/** 入队一个发布 job(对应 addPublishJob) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const input = body as Partial<PublishJobInput> | undefined;
  if (
    !input ||
    typeof input.taskId !== "string" ||
    typeof input.accountId !== "string" ||
    !input.payload ||
    typeof input.payload.title !== "string"
  ) {
    return jsonError("入队数据不合法");
  }
  try { validatePublishTime(input.scheduledAt); } catch(error) { return jsonError(error instanceof Error?error.message:'发布时间无效',400); }
  const payload = input.payload as PublishJobPayload;
  if (payload.extension !== undefined) return jsonError("插件任务须通过专用发布接口创建", 400);

  return withRequestTenant(req, auth.user.id, connection => withCreationQuota(connection, auth.user.id, "monthlyPublishLimit", async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    const [task] = await db.select().from(planTasks).where(and(eq(planTasks.id, input.taskId!), eq(planTasks.profileId, profileId)));
    if (!task) return jsonError("当前工作空间中没有该任务", 404);
    if (task.status === "skipped") return jsonError("任务已跳过，请先在日历恢复任务", 409);

    await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).for("share");

    // 每月发布上限:在**入队时**就拦,而不是等发出去 —— 计数口径就是 publishJobs.createdAt
    const denied = await guardCreate({ userId: auth.user.id, db, field: "monthlyPublishLimit" });
    if (denied) return denied;

    // 从账号表取 channel(避免 client 传错)+ 跨档案保护(评审 #177 blocker-④):
    // WHERE 加 profileId,防止一个用户切到 B 档案后用 A 档案 accountId 入队 →
    // publisher 写错档案。404 不区分「账号不存在」与「不属于本档案」(防信息泄漏)。
    const acct = (
      await db
        .select({ channel: mediaAccounts.channel })
        .from(mediaAccounts)
        .where(and(eq(mediaAccounts.id, input.accountId as string), accountInProfile(profileId))).for("share")
        .limit(1)
    )[0];
    if (!acct) return jsonError("账号不存在", 404);
    if (acct.channel !== task.channel) return jsonError("发布账号与任务渠道不一致", 409);
    if (payload.dispatch === "extension") {
      try { validatePublishPayload(payload, acct.channel as Channel); } catch(error) { return jsonError(error instanceof Error ? error.message : "发布内容不合法", 400); }
    }

    const job: typeof publishJobs.$inferInsert = {
      id: cryptoRandomId(),
      taskId: input.taskId as string,
      profileId,
      accountId: input.accountId as string,
      channel: acct.channel as Channel,
      status: "queued",
      scheduledAt: input.scheduledAt ?? Date.now(),
      startedAt: null,
      finishedAt: null,
      attemptCount: 0,
      lastError: null,
      publishRecordId: null,
      payload,
      createdAt: Date.now(),
    };
    await db.insert(publishJobs).values(job).onConflictDoNothing();
    return NextResponse.json({ job });
  }));
}

function cryptoRandomId(): string {
  // 服务端无 @gravity/core genId 依赖(避免循环);落地简单的 ID 生成
  return `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// PublishJob 类型兜底,防止 typescript 在 narrative 推断
export type _PublishJob = PublishJob;
