import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { publishRecords } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

const STATUSES = new Set(["present", "missing", "unknown"]);

/**
 * 插件定时核实的回写入口（docs/53）。
 *
 * **只记录证据，不删除记录**：列表里没找到也可能是页面没加载/翻页没到/风控，
 * 连续两次 missing 只把 `deletionSuspectedAt` 设上，界面提示用户确认。
 * 真正的删除仍走 `/publishes/:id/deletion` 的用户断言。
 */
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const body = await readJson(req);
  const status = typeof body?.status === "string" ? body.status : "";
  if (!STATUSES.has(status)) return jsonError("核实状态不合法", 400);
  const detail = typeof body?.detail === "string" ? body.detail.trim().slice(0, 240) : "";
  const { id } = await params;

  return withRequestTenant(req, auth.user.id, async db => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("请先选择档案", 409);
    return db.transaction(async tx => {
      const [record] = await tx.select().from(publishRecords)
        .where(and(eq(publishRecords.id, id), eq(publishRecords.profileId, profileId)))
        .for("update");
      if (!record) return jsonError("发布记录不存在", 404);
      if (record.deletedAt !== null) return NextResponse.json({ record });
      if (record.source === "external") return jsonError("导入作品不做自动核实", 409);
      if (record.channel !== "zhihu") return jsonError("当前只支持核实知乎作品", 409);

      const now = Date.now();
      const patch: {
        lastVerifiedAt: number;
        verificationDetail: string;
        missingChecks?: number;
        deletionSuspectedAt?: number | null;
      } = {
        lastVerifiedAt: now,
        verificationDetail: detail || (status === "present" ? "在创作中心列表中找到" : status === "missing" ? "未在创作中心列表中找到" : "无法核实"),
      };
      if (status === "present") {
        patch.missingChecks = 0;
        patch.deletionSuspectedAt = null;
      } else if (status === "missing") {
        const missingChecks = (record.missingChecks ?? 0) + 1;
        patch.missingChecks = missingChecks;
        if (record.deletionSuspectedAt === null && missingChecks >= 2) patch.deletionSuspectedAt = now;
      }
      const [updated] = await tx.update(publishRecords).set(patch).where(eq(publishRecords.id, id)).returning();
      return NextResponse.json({ record: updated });
    });
  });
}
