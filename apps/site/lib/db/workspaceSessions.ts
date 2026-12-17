import { workspaceKey } from "./workspaceContext";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "./tenantDb";
import { chatSessions, tenantKv } from "./tenantSchema";

/** 同一设备登录态下，每个工作空间记住最后使用的会话。 */
export function workspaceSessionKey(profileId: string): string {
  return `${workspaceKey("active_session_id")}:profile:${profileId}`;
}

/** 兼容尚无独立记忆键的旧工作空间；只记住归属核实过的当前会话。 */
export async function rememberActiveWorkspaceSession(db: TenantDb): Promise<void> {
  const [profile] = await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1);
  const [active] = await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_session_id"))).limit(1);
  if (!profile?.value || !active?.value) return;
  const [session] = await db.select({ id: chatSessions.id }).from(chatSessions)
    .where(and(eq(chatSessions.id, active.value), eq(chatSessions.profileId, profile.value))).limit(1);
  if (session) await db.insert(tenantKv).values({ key: workspaceSessionKey(profile.value), value: session.id })
    .onConflictDoUpdate({ target: tenantKv.key, set: { value: session.id } });
}
