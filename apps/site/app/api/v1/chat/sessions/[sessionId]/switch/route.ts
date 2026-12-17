import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { chatSessions, tenantKv } from "@/lib/db/tenantSchema";
import { workspaceSessionKey } from "@/lib/db/workspaceSessions";

export const runtime = "nodejs";

/** 切换同一档案的历史会话,保留会话和消息。 */
export async function POST(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { sessionId } = await params;
  return withRequestTenant(req, auth.user.id, async (db) => db.transaction(async (tx) => {
    const profileId = await activeProfileId(tx);
    if (!profileId) return jsonError("请先选择档案", 403);
    const row = (await tx.select({ profileId: chatSessions.profileId })
      .from(chatSessions).where(eq(chatSessions.id, sessionId)).limit(1))[0];
    if (!row) return jsonError("会话不存在", 404);
    if (row.profileId !== profileId) return jsonError("会话不属于当前档案", 403);
    await tx.insert(tenantKv).values({ key: workspaceKey("active_session_id"), value: sessionId })
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: sessionId } });
    await tx.insert(tenantKv).values({ key: workspaceSessionKey(profileId), value: sessionId })
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: sessionId } });
    return NextResponse.json({ ok: true });
  }));
}
