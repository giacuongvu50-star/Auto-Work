import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { initialWorkspace, recoveryLine, type WorkspaceStartInput, type WorkspaceStartResult } from "@gravity/core";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { guardCreate, lockCreationQuota } from "@/lib/billing/entitlements";
import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { workspaceSessionKey, rememberActiveWorkspaceSession } from "@/lib/db/workspaceSessions";
import { chatMessages, chatSessions, profiles, tenantKv } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 只列当前账号真实聊过的未建档会话，不把空开场白当成工作空间。 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  return withRequestTenant(req, auth.user.id, async db => {
    const rows = await db.select({
      sessionId: chatSessions.id, title: chatSessions.title, createdAt: chatSessions.createdAt,
      messageCount: sql<number>`count(*)::integer`,
    }).from(chatSessions).innerJoin(chatMessages, eq(chatMessages.sessionId, chatSessions.id))
      .where(isNull(chatSessions.profileId)).groupBy(chatSessions.id)
      .having(sql`count(*) filter (where ${chatMessages.role} = 'user') > 0`)
      .orderBy(asc(chatSessions.createdAt));
    return NextResponse.json({ sessions: rows.map(row => ({ ...row, line: recoveryLine(row.title) })) });
  });
}

/** 新建/恢复工作空间。所有数据一次提交，请求 ID 可安全重试。 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const body = await readJson(req);
  if (!body || typeof body.requestId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(body.requestId) ||
      (body.line !== "product" && body.line !== "personal") ||
      (body.recoverySessionId !== undefined && (typeof body.recoverySessionId !== "string" || !body.recoverySessionId || body.recoverySessionId.length > 200))) {
    return jsonError("工作空间创建参数不合法");
  }
  const input: WorkspaceStartInput = { requestId: body.requestId, line: body.line,
    ...(typeof body.recoverySessionId === "string" ? { recoverySessionId: body.recoverySessionId } : {}) };
  return withRequestTenant(req, auth.user.id, db => db.transaction(async tx => {
    await lockCreationQuota(tx, auth.user.id, "maxProfiles");
    // 同账号并发创建时，配额检查、恢复归属和去重也需要串行。
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`workspace-create:${auth.user.id}`}))`);
    const operationKey = `workspace-create:${input.requestId}`;
    const [operation] = await tx.select().from(tenantKv).where(eq(tenantKv.key, operationKey)).limit(1);
    let result: WorkspaceStartResult;
    if (operation) {
      const previous = JSON.parse(operation.value) as WorkspaceStartInput & { profileId: string; sessionId: string };
      if (previous.line !== input.line || previous.recoverySessionId !== input.recoverySessionId) return jsonError("请勿将同一创建请求用于不同工作空间", 409);
      const [profile] = await tx.select().from(profiles).where(and(eq(profiles.id, previous.profileId), isNull(profiles.deletedAt))).limit(1);
      const [session] = await tx.select().from(chatSessions).where(and(eq(chatSessions.id, previous.sessionId), eq(chatSessions.profileId, previous.profileId))).limit(1);
      if (!profile || !session) return jsonError("该工作空间已被归档或删除，请从列表核对后重新创建", 409);
      result = { profile: { ...profile.data, id: profile.id, kind: profile.kind } as WorkspaceStartResult["profile"], session };
    } else {
      const draft = initialWorkspace(input, Date.now());
      if (input.recoverySessionId) {
        const [session] = await tx.select().from(chatSessions).where(and(eq(chatSessions.id, input.recoverySessionId), isNull(chatSessions.profileId))).limit(1);
        if (!session) return jsonError("该未建档对话不存在或已恢复，请刷新工作空间列表", 409);
        const [message] = await tx.select({ id: chatMessages.id }).from(chatMessages)
          .where(and(eq(chatMessages.sessionId, session.id), eq(chatMessages.role, "user"))).limit(1);
        if (!message) return jsonError("该对话尚无用户消息");
        draft.session = { ...session, profileId: draft.profile.id };
      }
      const denied = await guardCreate({ userId: auth.user.id, db: tx, field: "maxProfiles" });
      if (denied) return denied;
      await tx.insert(profiles).values({ id: draft.profile.id, kind: input.line, data: { ...draft.profile }, createdAt: draft.profile.createdAt, updatedAt: draft.profile.updatedAt });
      if (input.recoverySessionId) {
        await tx.update(chatSessions).set({ profileId: draft.profile.id }).where(eq(chatSessions.id, draft.session.id));
      } else {
        await tx.insert(chatSessions).values({ ...draft.session, profileId: draft.profile.id });
        const { id, sessionId, role, content, createdAt } = draft.greeting;
        await tx.insert(chatMessages).values({ id, sessionId, role, content, createdAt });
      }
      result = { profile: draft.profile, session: draft.session };
      await tx.insert(tenantKv).values({ key: operationKey, value: JSON.stringify({ ...input, profileId: result.profile.id, sessionId: result.session.id }) });
    }
    await rememberActiveWorkspaceSession(tx);
    for (const [key, value] of [
      [workspaceKey("active_profile_id"), result.profile.id],
      [workspaceKey("active_session_id"), result.session.id],
      [workspaceKey("active_line"), result.profile.kind],
      [workspaceSessionKey(result.profile.id), result.session.id],
    ]) await tx.insert(tenantKv).values({ key, value }).onConflictDoUpdate({ target: tenantKv.key, set: { value } });
    await tx.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("last_page_text")));
    return NextResponse.json(result);
  }));
}
