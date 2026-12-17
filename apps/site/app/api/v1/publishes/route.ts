import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { capturePublishedNote } from "@/lib/db/publishedNoteRepo";
import { CollectionError } from "@/lib/db/collectionRepo";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { mediaAccounts, planTasks, publishRecords } from "@/lib/db/tenantSchema";
import type { Channel, PublishRecord } from "@gravity/core";

export const runtime = "nodejs";

/** 某任务的发布记录(对应 listPublishRecordsForTask) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const taskId = new URL(req.url).searchParams.get("taskId");
  if (!taskId) return jsonError("缺少 taskId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ records: [] });
    const records = await db
      .select()
      .from(publishRecords)
      .where(and(eq(publishRecords.taskId, taskId), eq(publishRecords.profileId, profileId)))
      .orderBy(desc(publishRecords.publishedAt));
    return NextResponse.json({ records });
  });
}

/** 记录发布(对应 addPublishRecord,幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  if (Object.hasOwn(body, "capture") && Object.hasOwn(body, "record")) {
    return jsonError("capture 与 record 不能同时传入", 400);
  }
  if (body.capture && typeof body.capture === "object" && !Array.isArray(body.capture)) {
    try { return await withRequestTenant(req, auth.user.id, async db => NextResponse.json(await capturePublishedNote(db, body.capture as Record<string, unknown>))); }
    catch (error) { if (error instanceof CollectionError) return jsonError(error.message, error.status); throw error; }
  }
  const r = body.record as Partial<PublishRecord> | undefined;
  if (!r || typeof r.id !== "string" || typeof r.taskId !== "string" || typeof r.url !== "string") {
    return jsonError("发布记录数据不合法");
  }

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    const [task] = await db.select().from(planTasks).where(and(eq(planTasks.id, r.taskId!), eq(planTasks.profileId, profileId)));
    if (!task) return jsonError("当前工作空间中没有该任务", 404);
    if (task.channel !== (r.channel ?? "xiaohongshu")) return jsonError("发布作品与任务渠道不一致", 409);
    if (r.accountId) {
      const [account] = await db.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, r.accountId), accountInProfile(profileId)));
      if (!account || account.channel !== (r.channel ?? "xiaohongshu")) return jsonError("发布账号与作品渠道不一致", 409);
    }
    const recordRow: {
      id: string;
      taskId: string;
      profileId: string;
      accountId: string | null;
      channel: Channel;
      url: string;
      title: string | null;
      utmCampaign: string | null;
      publishedAt: number;
      variantId: string | null;
    } = {
      id: r.id as string,
      taskId: r.taskId as string,
      profileId,
      accountId: r.accountId ?? null,
      channel: (r.channel ?? "xiaohongshu") as Channel,
      url: r.url as string,
      title: typeof r.title === "string" ? r.title.trim().slice(0, 200) || null : null,
      utmCampaign: r.utmCampaign ?? null,
      publishedAt: r.publishedAt ?? Date.now(),
      variantId: r.variantId ?? null,
    };
    const inserted = await db.insert(publishRecords).values(recordRow).onConflictDoNothing().returning({ id: publishRecords.id });
    if (!inserted.length) {
      const [existing] = await db.select().from(publishRecords).where(and(eq(publishRecords.id, recordRow.id), eq(publishRecords.profileId, profileId)));
      if (!existing || existing.taskId !== recordRow.taskId || existing.channel !== recordRow.channel || existing.url !== recordRow.url || existing.accountId !== recordRow.accountId || existing.variantId !== recordRow.variantId) {
        return jsonError("发布记录编号已被占用，请重新保存", 409);
      }
    }
    return NextResponse.json({ ok: true });
  });
}
