import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { withTenant } from "@/lib/db/tenantDb";
import { channelAccounts, publishJobs } from "@/lib/db/tenantSchema";
import { getPublisher } from "@/lib/channels/publishers";
import { isExpiringSoon } from "@/lib/channels/tokenManager";
import { guardCreate, withCreationQuota } from "@/lib/billing/entitlements";
import { genId } from "@gravity/core";
import { writeAlert } from "@/lib/alerts/outbox";

export const runtime = "nodejs";

/** 27-D §12.2:POST /api/v1/channel-accounts/{id}/publish
 * Body: { title?, body, images?, video?, publishMode: 'now'|'scheduled', scheduledAt? }
 * 流程:
 * 1. 查 channel_accounts(锁行,带 access_token)
 * 2. 检查 token 即将过期(5min 内)→ 主动刷一次
 * 3. 写 publish_jobs(queued)+ 立即走 publisher.publish(同步)
 * 4. 成功 → 改 publish_jobs.status='succeeded' + 回填 platform_content_id
 * 5. 失败 → 改 publish_jobs.status='failed_permanent' + 写 automation.failed 告警
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id: accountId } = await ctx.params;
  const user = auth.user;

  let body: {
    title?: string;
    body: string;
    images?: string[];
    video?: { url: string; cover?: string; durationSec: number };
    publishMode: "now" | "scheduled";
    scheduledAt?: number;
  };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "请求体须为 JSON 对象" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (typeof body.body !== "string" || !body.body.trim() || !["now", "scheduled"].includes(body.publishMode)) {
    return NextResponse.json({ error: "body / publishMode 必填" }, { status: 400 });
  }
  if (body.publishMode === "scheduled" && !body.scheduledAt) {
    return NextResponse.json({ error: "scheduledAt 必填(scheduled 模式)" }, { status: 400 });
  }

  // 1. 查账号(在租户 schema)
  const account = await withTenant(user.id, async (tx) => {
    const rows = await tx
      .select()
      .from(channelAccounts)
      .where(and(eq(channelAccounts.id, accountId), eq(channelAccounts.autoDisabled, false)))
      .limit(1);
    return rows[0];
  });
  if (!account) {
    return NextResponse.json({ error: "账号不存在或已自动禁用" }, { status: 404 });
  }

  // 2. 检查 token(简化为 console.log,真接 SDK 时调用 tokenManager.refreshToken)
  if (isExpiringSoon(account.tokenExpiresAt)) {
    console.log(
      `[channels/publish] account=${accountId} token 5min 内过期,主动刷新(PR-D2 mock 模式暂只 log,真接 SDK 时调 tokenManager.refreshToken)`,
    );
  }

  // 3. 写 publish_jobs(queued)
  const jobId = genId("pubjob");
  const now = Date.now();
  const denied = await withTenant(user.id, db => withCreationQuota(db, user.id, "monthlyPublishLimit", async (tx) => {
    const denied = await guardCreate({ userId: user.id, db: tx, field: "monthlyPublishLimit" });
    if (denied) return denied;
    // drizzle 0.45.2 把 .primaryKey() 字段推断为 omit(never),as never 强转绕过
    await tx.insert(publishJobs).values({
      id: jobId,
      taskId: body.title ?? "manual",          // v1 简化:无 task 关联
      profileId: account.profileId,
      accountId: account.id,
      channelAccountId: account.id,
      platformContentId: null,
      channel: account.channel,
      status: "running",
      scheduledAt: body.scheduledAt ?? now,
      startedAt: now,
      attemptCount: 1,
      createdAt: now,
      payload: {
        title: body.title,
        body: body.body,
        images: body.images,
        video: body.video,
        scheduledAt: body.scheduledAt,
      },
    } as never);
    return null;
  }));
  if (denied) return denied;

  // 4. 调 publisher(MockChannelPublisher → 返 ok + fake id)
  const publisher = getPublisher(account.channel);
  const result = await publisher.publish(account.id, {
    title: body.title,
    body: body.body,
    images: body.images,
    video: body.video,
    publishMode: body.publishMode,
    scheduledAt: body.scheduledAt,
  });

  // 5. 写 publish_jobs(succeeded / failed_permanent) + outbox 告警(失败时)
  if (result.ok) {
    await withTenant(user.id, async (tx) => {
      await tx
        .update(publishJobs)
        .set({
          status: "succeeded",
          finishedAt: Date.now(),
          platformContentId: result.platformContentId ?? null,
        })
        .where(eq(publishJobs.id, jobId));
    });
    return NextResponse.json({ ok: true, jobId, result });
  }

  await withTenant(user.id, async (tx) => {
    await tx
      .update(publishJobs)
      .set({
        status: "failed_permanent",
        finishedAt: Date.now(),
        lastError: result.errorMessage ?? result.errorCode ?? "unknown",
      })
      .where(eq(publishJobs.id, jobId));
  });
  // 写 automation.failed outbox(失败不抛,console.error)
  try {
    await writeAlert({
      userId: user.id,
      tenantId: user.id,
      eventType: "automation.failed",
      templateVars: {
        jobId,
        jobKind: "scheduled_publish",
        errorCode: result.errorCode ?? "unknown",
        errorMessage: result.errorMessage ?? "",
        channel: account.channel,
        accountId: account.id,
      },
      dedupeKey: `autojob:${jobId}:${result.errorCode ?? "unknown"}`,
    });
  } catch (err) {
    console.error("[channels/publish] 写 automation.failed outbox 失败:", err);
  }
  return NextResponse.json(
    { ok: false, jobId, error: result.errorMessage ?? result.errorCode ?? "unknown" },
    { status: 502 },
  );
}
