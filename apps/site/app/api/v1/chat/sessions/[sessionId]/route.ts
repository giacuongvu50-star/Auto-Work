import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { chatMessages, chatSessions, tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

type Params = { params: Promise<{ sessionId: string }> };

/**
 * 硬删单个会话及其所有消息(评审 #177):
 * - chatMessages 表无 FK 级联,事务内先 messages 后 session,任一失败整体回滚不留孤儿
 * - 跨档案保护:必须归属当前活跃档案才允许删(防越权)
 * - **只在删的是活跃会话时**才清 tenantKv.active_session_id,让客户端 ensureActiveSession 兜底;
 *   删非活跃会话时当前对话不受影响(与 localRepo.deleteSession 同语义)
 */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { sessionId } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    const row = (
      await db
        .select({ id: chatSessions.id, profileId: chatSessions.profileId })
        .from(chatSessions)
        .where(eq(chatSessions.id, sessionId))
        .limit(1)
    )[0];
    if (!row) return jsonError("会话不存在", 404);
    if (row.profileId !== profileId) {
      return jsonError("会话不属于当前档案", 403);
    }
    // pg-core 事务:chatMessages 无 FK 级联,事务内先 messages 后 session,
    // 任一失败整体回滚不留孤儿;同时清 tenantKv.active_session_id 指针
    await db.transaction(async (tx) => {
      await tx.delete(chatMessages).where(eq(chatMessages.sessionId, sessionId));
      await tx.delete(chatSessions).where(eq(chatSessions.id, sessionId));
      // 只在删的**就是**当前活跃会话时才清指针 —— 无条件清的话,用户从历史下拉
      // 删掉一条旧会话,正在聊的那条也会被清掉,ensureActiveSession 兜底又建一个新的,
      // 当前对话在界面上凭空消失。localRepo.deleteSession 本来就是这么判的(getActiveSessionId()
      // === sessionId 才清),这里补齐,让两种模式行为一致。
      const active = (
        await tx.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_session_id"))).limit(1)
      )[0];
      if (active?.value === sessionId) {
        await tx
          .update(tenantKv)
          .set({ value: "" })
          .where(eq(tenantKv.key, workspaceKey("active_session_id")));
      }
    });
    return NextResponse.json({ ok: true });
  });
}