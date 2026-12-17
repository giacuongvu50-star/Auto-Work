import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import {
  assets,
  chatMessages,
  chatSessions,
  contents,
  diagnoses,
  metricEntries,
  planTasks,
  plans,
  profiles,
  publishRecords,
  strategies,
  tenantKv,
  weeklyReviews,
} from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ profileId: string }> };

/** 删除档案及级联业务数据(对应 deleteProfile;共享素材 profile_id 为 null 不动) */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { profileId } = await params;

  console.log(
    `[gravity-audit] delete profile=${profileId} user=${auth.user.id} at=${new Date().toISOString()}`,
  );

  return withRequestTenant(req, auth.user.id, async (db) => {
    // 全部删除 + filePaths 收集在同事务(ORANGE #7 防半删;ORANGE #8 把素材文件路径返回给客户端 unlink)
    const result = await db.transaction(async (tx) => {
      // 1. 先查本档案下所有素材的 filePath,供客户端 unlink(共享素材 profile_id 为 null 不动)
      const filePaths = (
        await tx
          .select({ filePath: assets.filePath })
          .from(assets)
          .where(and(eq(assets.profileId, profileId), isNotNull(assets.filePath)))
      )
        .map((r) => r.filePath)
        .filter((p): p is string => typeof p === "string" && p.length > 0);

      const sessionIds = (
        await tx
          .select({ id: chatSessions.id })
          .from(chatSessions)
          .where(eq(chatSessions.profileId, profileId))
      ).map((r) => r.id);
      if (sessionIds.length) {
        await tx.delete(chatMessages).where(inArray(chatMessages.sessionId, sessionIds));
      }

      await tx.delete(diagnoses).where(eq(diagnoses.profileId, profileId));
      await tx.delete(strategies).where(eq(strategies.profileId, profileId));
      await tx.delete(plans).where(eq(plans.profileId, profileId));
      await tx.delete(planTasks).where(eq(planTasks.profileId, profileId));
      await tx.delete(contents).where(eq(contents.profileId, profileId));
      await tx.delete(assets).where(eq(assets.profileId, profileId));
      await tx.delete(publishRecords).where(eq(publishRecords.profileId, profileId));
      await tx.delete(metricEntries).where(eq(metricEntries.profileId, profileId));
      await tx.delete(weeklyReviews).where(eq(weeklyReviews.profileId, profileId));
      await tx.delete(chatSessions).where(eq(chatSessions.profileId, profileId));
      await tx.delete(profiles).where(eq(profiles.id, profileId));

      // 若删的是当前活跃档案,清活跃指针
      const active = (
        await tx.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1)
      )[0];
      if (active?.value === profileId) {
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id")));
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_session_id")));
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_line")));
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("last_page_text")));
      }

      return { filePaths };
    });

    return NextResponse.json({ ok: true, filePaths: result.filePaths });
  });
}
