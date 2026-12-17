import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { metricEntries, publishJobs, publishRecords } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** 删除 Gravity 内的发布记录及指标，不会删除平台上的作品。 */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("请先选择档案", 409);
    const [existing] = await db
      .select({ id: publishRecords.id })
      .from(publishRecords)
      .where(and(eq(publishRecords.id, id), eq(publishRecords.profileId, profileId)));
    if (!existing) return jsonError("发布记录不存在", 404);

    await db.transaction(async (tx) => {
      await tx.update(publishJobs).set({ publishRecordId: null }).where(
        and(eq(publishJobs.publishRecordId, id), eq(publishJobs.profileId, profileId)),
      );
      await tx.delete(metricEntries).where(
        and(eq(metricEntries.publishRecordId, id), eq(metricEntries.profileId, profileId)),
      );
      await tx.delete(publishRecords).where(
        and(eq(publishRecords.id, id), eq(publishRecords.profileId, profileId)),
      );
    });
    return NextResponse.json({ ok: true });
  });
}
