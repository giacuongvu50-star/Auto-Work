import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { assets, tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ assetId: string }> };

/** 删除素材元数据(软删进回收站;本地文件由客户端在到期清除时清理)
 *  校验档案归属,与 restore 同形(ORANGE #12) */
export async function DELETE(req: Request, { params }: Params) {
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
      .set({ deletedAt: Date.now() })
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
