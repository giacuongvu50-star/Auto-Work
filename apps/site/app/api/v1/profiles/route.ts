import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { guardCreate, withCreationQuota } from "@/lib/billing/entitlements";
import { chatSessions, profiles, tenantKv } from "@/lib/db/tenantSchema";
import type { Line } from "@gravity/core";

export const runtime = "nodejs";

/** 当前活跃档案(对应 getActiveProfile) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const kv = (await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1))[0];
    if (!kv?.value) return NextResponse.json({ profile: null });
    // and(isNull(deletedAt)):活跃指针若指向已归档档案,视同没有活跃档案
    const row = (
      await db
        .select()
        .from(profiles)
        .where(and(eq(profiles.id, kv.value), isNull(profiles.deletedAt)))
        .limit(1)
    )[0];
    return NextResponse.json({
      profile: row ? { ...(row.data as object), id: row.id, kind: row.kind } : null,
    });
  });
}

/** 保存档案并设为活跃(对应 saveProfile,upsert 保证幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const profile = body.profile as
    | { id?: unknown; kind?: unknown; createdAt?: unknown; updatedAt?: unknown }
    | undefined;
  if (!profile || typeof profile.id !== "string" || (profile.kind !== "product" && profile.kind !== "personal")) {
    return jsonError("档案数据不合法");
  }
  const id = profile.id;
  const kind = profile.kind as Line;
  const createdAt = typeof profile.createdAt === "number" ? profile.createdAt : Date.now();
  const updatedAt = typeof profile.updatedAt === "number" ? profile.updatedAt : Date.now();
  const profileRow: {
    id: string;
    kind: Line;
    data: Record<string, unknown>;
    createdAt: number;
    updatedAt: number;
  } = { id, kind, data: profile as unknown as Record<string, unknown>, createdAt, updatedAt };

  return withRequestTenant(req, auth.user.id, connection => withCreationQuota(connection, auth.user.id, "maxProfiles", async (db) => {
    const profileKvRow: { key: string; value: string } = { key: workspaceKey("active_profile_id"), value: id };
    // **只在新增时**查上限:这个端点是 upsert,已存在的档案走的是「更新」分支 ——
    // 无条件检查会把「编辑已有档案」也拦掉,那是误伤。
    const existing = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.id, profileRow.id))
      .limit(1);
    if (existing.length === 0) {
      const denied = await guardCreate({ userId: auth.user.id, db, field: "maxProfiles" });
      if (denied) return denied;
    }
    await db
      .insert(profiles)
      .values(profileRow)
      .onConflictDoUpdate({
        target: profiles.id,
        set: { kind: profileRow.kind, data: profileRow.data, updatedAt: profileRow.updatedAt },
      });
    await db
      .insert(tenantKv)
      .values(profileKvRow)
      .onConflictDoUpdate({ target: tenantKv.key, set: { value: profileKvRow.value } });
    // 旧客户端建档前的当前会话仍可归属新档案，其他历史会话留待用户明确恢复。
    const [activeChat] = await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_session_id"))).limit(1);
    // 兼容旧建档流程时也只关联当前会话；完善已有空间不能吸收其他未建档对话。
    if (existing.length === 0 && activeChat?.value) await db
      .update(chatSessions)
      .set({ profileId: id })
      .where(and(or(isNull(chatSessions.profileId), eq(chatSessions.profileId, "")), lte(chatSessions.createdAt, createdAt), eq(chatSessions.id, activeChat.value)));
    return NextResponse.json({ ok: true });
  }));
}

/** 清空活跃档案指针(对应 clearActiveProfile:只清指针与落地页文本,不删档案行) */
export async function DELETE(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    await db.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id")));
    await db.delete(tenantKv).where(eq(tenantKv.key, workspaceKey("last_page_text")));
    return NextResponse.json({ ok: true });
  });
}
