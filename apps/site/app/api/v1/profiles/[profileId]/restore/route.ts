import { withRequestTenant } from "@/lib/db/workspaceContext";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { guardCreate, withCreationQuota } from "@/lib/billing/entitlements";
import { profiles } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ profileId: string }> };

/**
 * 还原归档档案:清 deleted_at。不自动切为活跃 —— 切换由客户端显式发起。
 *
 * 响应三态(与 #161 archive 同样的事务-区分模式):
 * - 200 { ok: true } 正常还原
 * - 200 { ok: true, alreadyRestored: true } 档案存在但 deleted_at 已为 null(幂等 no-op)
 * - 404 "档案不存在"
 *
 * 注:M4 审计 trail 同步在本 PR 加 console.log 记录 actor / target / at。
 */
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { profileId } = await params;

  if (!profileId) return jsonError("缺少 profileId", 400);

  console.log(
    `[gravity-audit] restore profile=${profileId} user=${auth.user.id} at=${new Date().toISOString()}`,
  );

  return withRequestTenant(req, auth.user.id, db => withCreationQuota(db, auth.user.id, "maxProfiles", async tx => {
    const [existing] = await tx.select().from(profiles).where(eq(profiles.id, profileId)).for("update");
    if (!existing) return jsonError("档案不存在", 404);
    if (existing.deletedAt === null) return NextResponse.json({ ok: true, alreadyRestored: true });
    // 仅真正恢复的档案占用新名额，重复请求不应在满额时失败。
    const denied = await guardCreate({ userId: auth.user.id, db: tx, field: "maxProfiles" });
    if (denied) return denied;
    await tx.update(profiles).set({ deletedAt: null, updatedAt: Date.now() }).where(eq(profiles.id, profileId));
    return NextResponse.json({ ok: true });
  }));
}
