import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { assets, tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 永久删除当前档案或共享的回收站素材，返回路径供客户端清理本地文件。 */
export async function DELETE(req: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { assetId } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const [active] = await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1);
    if (!active?.value) return jsonError("当前无活跃档案", 400);

    // DELETE RETURNING 原子地检查回收站状态，避免恢复中的素材被删除。
    const [purged] = await db.delete(assets).where(and(
      eq(assets.id, assetId),
      isNotNull(assets.deletedAt),
      or(eq(assets.profileId, active.value), isNull(assets.profileId)),
    )).returning({ filePath: assets.filePath });
    if (!purged) return jsonError("素材不在当前档案的回收站中", 404);
    return NextResponse.json({ ok: true, filePath: purged.filePath });
  });
}
