import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { profiles, tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ profileId: string }> };

/**
 * 归档档案(软删):置 deleted_at,业务数据一律不动 —— 还原时要原样回来。
 * 归档的若是当前活跃档案,一并清掉活跃指针,否则界面会指向一个已进回收站的档案。
 *
 * 幂等性:已归档再点归档不再重置 deletedAt(否则 15 天回收期被无限续期)。
 * 响应:{ok:true} | {ok:true, alreadyArchived:true} | 404 "档案不存在"。
 */
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { profileId } = await params;

  if (!profileId) return jsonError("缺少 profileId", 400);

  console.log(
    `[gravity-audit] archive profile=${profileId} user=${auth.user.id} at=${new Date().toISOString()}`,
  );

  return withRequestTenant(req, auth.user.id, async (db) => {
    const result = await db.transaction(async (tx) => {
      const rows = await tx
        .update(profiles)
        .set({ deletedAt: Date.now(), updatedAt: Date.now() })
        .where(and(eq(profiles.id, profileId), isNull(profiles.deletedAt)))
        .returning({ id: profiles.id });

      if (rows.length === 0) {
        // 0 行命中:要么档案不存在,要么 deleted_at != null(已归档)。
        // 在同一个事务里 SELECT 区分;已归档 → 幂等成功,不重置 deletedAt
        // (防 15 天回收期被无限续期,审查 #27 的修复)。
        const existing = (
          await tx
            .select({ id: profiles.id, deletedAt: profiles.deletedAt })
            .from(profiles)
            .where(eq(profiles.id, profileId))
            .limit(1)
        )[0];
        if (!existing) return { kind: "not-found" as const };
        return { kind: "already-archived" as const };
      }

      const active = (
        await tx.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1)
      )[0];
      if (active?.value === profileId) {
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id")));
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_session_id")));
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_line")));
        await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("last_page_text")));
      }
      return { kind: "archived" as const };
    });

    if (result.kind === "not-found") return jsonError("档案不存在", 404);
    // 不可逆操作留痕:出问题时能回答「谁在什么时候归档了哪个档案」(review #6)
    if (result.kind === "archived") {
      console.log(`[gravity] archive profile user=${auth.user.id} profile=${profileId}`);
    }
    if (result.kind === "already-archived") {
      // 幂等:再点归档是合法操作,UI 拿 alreadyArchived 标志展示
      // 「已在回收站」类提示,不报错也不弹 toast。
      return NextResponse.json({ ok: true, alreadyArchived: true });
    }
    return NextResponse.json({ ok: true });
  });
}
