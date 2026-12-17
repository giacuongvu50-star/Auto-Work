import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { KV_KEYS } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 重置工作台:清空四个设备态指针(对应客户端 resetWorkbench,不删档案数据) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    await db.delete(tenantKv).where(inArray(tenantKv.key, KV_KEYS.map(workspaceKey)));
    return NextResponse.json({ ok: true });
  });
}
