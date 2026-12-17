import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { strategies } from "@/lib/db/tenantSchema";
import { activeProfileId } from "@/lib/db/activeProfile";

export const runtime = "nodejs";

/** 确认策略(对应 confirmStrategy:写入 confirmedAt) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const strategyId = typeof body.strategyId === "string" ? body.strategyId : "";
  if (!strategyId) return jsonError("缺少 strategyId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("策略不存在", 404);
    const rows = await db.update(strategies).set({ confirmedAt: Date.now() })
      .where(and(eq(strategies.id, strategyId), eq(strategies.profileId, profileId)))
      .returning({ id: strategies.id });
    if (!rows.length) return jsonError("策略不存在", 404);
    return NextResponse.json({ ok: true });
  });
}
