import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { isKvKey, jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 读单个设备态指针(active_line / active_profile_id / active_session_id / last_page_text) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!isKvKey(key)) return jsonError("未知的 kv 键");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const row = (await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey(key))).limit(1))[0];
    return NextResponse.json({ key, value: row?.value ?? null });
  });
}

/** 写单个设备态指针(键白名单) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const key = typeof body.key === "string" ? body.key : "";
  const value = typeof body.value === "string" ? body.value : "";
  if (!isKvKey(key)) return jsonError("未知的 kv 键");

  return withRequestTenant(req, auth.user.id, async (db) => {
    await db
      .insert(tenantKv)
      .values({ key: workspaceKey(key), value })
      .onConflictDoUpdate({ target: tenantKv.key, set: { value } });
    return NextResponse.json({ ok: true });
  });
}
