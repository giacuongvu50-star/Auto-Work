import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, desc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { chatSessions, profiles, tenantKv } from "@/lib/db/tenantSchema";
import { workspaceSessionKey, rememberActiveWorkspaceSession } from "@/lib/db/workspaceSessions";

export const runtime = "nodejs";

/** 切换活跃档案(对应 switchProfile:设 active_profile_id,会话跟随档案) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const profileId = typeof body.profileId === "string" ? body.profileId : "";
  if (!profileId) return jsonError("缺少 profileId");

  return withRequestTenant(req, auth.user.id, async (db) => db.transaction(async (db) => {
    // 不允许切到已归档档案 —— 得先还原
    const profile = (
      await db
        .select()
        .from(profiles)
        .where(and(eq(profiles.id, profileId), isNull(profiles.deletedAt)))
        .limit(1)
    )[0];
    if (!profile) return jsonError("档案不存在");
    await rememberActiveWorkspaceSession(db);

    await db
      .insert(tenantKv)
      .values({ key: workspaceKey("active_profile_id"), value: profileId })
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: profileId } });

    // 同步 active_line = profile.kind(ORANGE #4):侧栏 IA 读 /workbench/state.line,
    // product→personal 切换后不更新会导致侧栏仍按 A 线过滤。
    await db
      .insert(tenantKv)
      .values({ key: workspaceKey("active_line"), value: profile.kind })
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: profile.kind } });

    const [remembered] = await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceSessionKey(profileId))).limit(1);
    const savedSession = remembered ? (await db.select().from(chatSessions)
      .where(and(eq(chatSessions.id, remembered.value), eq(chatSessions.profileId, profileId))).limit(1))[0] : undefined;
    const session = savedSession ?? (
      await db
        .select()
        .from(chatSessions)
        .where(eq(chatSessions.profileId, profileId))
        .orderBy(desc(chatSessions.createdAt))
        .limit(1)
    )[0];
    if (session) {
      await db
        .insert(tenantKv)
        .values({ key: workspaceKey("active_session_id"), value: session.id })
        .onConflictDoUpdate({ target: tenantKv.key, set: { value: session.id } });
      await db.insert(tenantKv).values({ key: workspaceSessionKey(profileId), value: session.id })
        .onConflictDoUpdate({ target: tenantKv.key, set: { value: session.id } });
    } else {
      await db.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_session_id")));
    }
    await db.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("last_page_text")));

    return NextResponse.json({ ok: true });
  }));
}
