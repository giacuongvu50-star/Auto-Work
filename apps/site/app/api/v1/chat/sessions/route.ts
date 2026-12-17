import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { chatSessions, tenantKv } from "@/lib/db/tenantSchema";
import type { ChatSession } from "@gravity/core";
import { workspaceSessionKey } from "@/lib/db/workspaceSessions";

export const runtime = "nodejs";

/** 仅列出当前档案的历史会话;未选档案不显示其他档案的记录。 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ sessions: [], profileId: null });
    const sessions = await db
      .select({ id: chatSessions.id, title: chatSessions.title, createdAt: chatSessions.createdAt })
      .from(chatSessions)
      .where(eq(chatSessions.profileId, profileId))
      .orderBy(desc(chatSessions.createdAt));
    return NextResponse.json({ sessions, profileId });
  });
}

/** 新建会话并设为活跃(对应 createSession,幂等;会话归属当前活跃档案,建档期可为 null) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const s = body.session as Partial<ChatSession> | undefined;
  if (!s || typeof s.id !== "string") return jsonError("会话数据不合法");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    const sessionRow: { id: string; profileId: string | null; title: string; createdAt: number } = {
      id: s.id as string,
      profileId,
      title: s.title ?? "对话",
      createdAt: s.createdAt ?? Date.now(),
    };
    const sessionKvRow: { key: string; value: string } = { key: workspaceKey("active_session_id"), value: s.id as string };

    await db.insert(chatSessions).values(sessionRow).onConflictDoNothing();
    await db
      .insert(tenantKv)
      .values(sessionKvRow)
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: sessionKvRow.value } });
    if (profileId) await db.insert(tenantKv).values({ key: workspaceSessionKey(profileId), value: sessionKvRow.value })
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: sessionKvRow.value } });
    return NextResponse.json({ ok: true, profileId });
  });
}
