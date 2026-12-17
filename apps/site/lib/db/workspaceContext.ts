import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { eq, inArray, like, or, sql } from "drizzle-orm";
import { withTenant, type TenantDb } from "./tenantDb";
import { tenantKv } from "./tenantSchema";

const keys = ["active_profile_id", "active_session_id", "active_line", "last_page_text"];
const context = new AsyncLocalStorage<string>();

/** 新客户端按本机安装隔离并跨重新登录保留；旧客户端仍按会话隔离。 */
export function workspaceKey(key: string): string {
  const scope = context.getStore();
  return scope && keys.includes(key) ? `${scope}:${key}` : key;
}

export async function withRequestTenant<T>(req: Request, userId: string, fn: (db: TenantDb) => Promise<T>): Promise<T> {
  const token = req.headers.get("authorization");
  if (req.headers.get("x-gravity-workspace") !== "session-v1" || !token?.startsWith("Bearer ")) {
    return withTenant(userId, fn);
  }
  // 原始令牌永不落库；租户仍由已验证的 userId 决定。
  const sessionScope = `session:${createHash("sha256").update(token.slice(7)).digest("hex")}`;
  const device = req.headers.get('x-gravity-workspace-device');
  // The device ID only selects state inside the already authenticated tenant.
  // It never selects a user or grants access to a profile.
  const scope = device && /^[a-f0-9-]{36}$/.test(device) ? `device:${device}` : sessionScope;
  return context.run(scope, () => withTenant(userId, async db => {
    const marker = `${scope}:initialized`;
    const [ready] = await db.select().from(tenantKv).where(eq(tenantKv.key, marker)).limit(1);
    if (!ready) await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId + scope}))`);
      const [exists] = await tx.select().from(tenantKv).where(eq(tenantKv.key, marker)).limit(1);
      if (exists) return;
      const [oldSession] = scope !== sessionScope ? await tx.select().from(tenantKv).where(eq(tenantKv.key, `${sessionScope}:initialized`)).limit(1) : [];
      // An initialized but empty session is an intentional reset. Do not fall
      // through to old global pointers and resurrect a workspace the user left.
      const prefix = oldSession ? `${sessionScope}:` : '';
      const sourceKeys = keys.map(key => prefix + key);
      const legacy = await tx.select().from(tenantKv).where(or(inArray(tenantKv.key, sourceKeys), like(tenantKv.key, `${prefix}active\\_session\\_id:profile:%`)));
      for (const row of legacy) {
        const suffix = row.key.slice(prefix.length);
        await tx.insert(tenantKv).values({ key: `${scope}:${suffix}`, value: row.value }).onConflictDoNothing();
      }
      await tx.insert(tenantKv).values({ key: marker, value: "1" });
    });
    return fn(db);
  }));
}
