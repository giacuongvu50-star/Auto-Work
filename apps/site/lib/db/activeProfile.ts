import { workspaceKey } from "@/lib/db/workspaceContext";
import { and, eq, isNull } from "drizzle-orm";
import type { TenantDb } from "./tenantDb";
import { profiles, tenantKv } from "./tenantSchema";

/** 读取当前活跃档案 id(tenant_kv 里的设备态指针);无则 null */
export async function activeProfileId(db: TenantDb): Promise<string | null> {
  const row = (await db.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).limit(1))[0];
  if (row?.value && workspaceKey("active_profile_id") !== "active_profile_id") {
    const [profile] = await db.select({ id: profiles.id }).from(profiles).where(and(eq(profiles.id, row.value), isNull(profiles.deletedAt))).limit(1);
    return profile?.id ?? null;
  }
  return row?.value || null;
}
