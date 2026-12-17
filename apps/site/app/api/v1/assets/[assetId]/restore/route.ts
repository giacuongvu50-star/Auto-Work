import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { assets, tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ assetId: string }> };

/** 从回收站恢复素材(对应 restoreAsset:清空 deleted_at)
 *  校验档案归属:只能恢复「当前档案」或「共享」(profile_id is null)的素材,
 *  否则被改写重放的请求可恢复其他档案的素材(ORANGE #12) */
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { assetId } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const active = (
      await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1)
    )[0];
    if (!active?.value) return jsonError("当前无活跃档案", 400);

    const result = await db
      .update(assets)
      .set({ deletedAt: null })
      .where(
        and(
          eq(assets.id, assetId),
          or(eq(assets.profileId, active.value), isNull(assets.profileId)),
        ),
      )
      .returning({ id: assets.id });
    if (result.length === 0) {
      return NextResponse.json({ error: "素材不存在或不属于当前档案" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  });
}
