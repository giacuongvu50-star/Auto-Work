import { tenantSchemaName } from "@/lib/auth/tenant";
import { resetPool } from "./client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPgAvailable, newPgClient, pgUrl } from "./__tests__/setup";

/**
 * activeProfile.ts:读 tenant_kv.active_profile_id(无则 null)
 *
 * 注意:必须在 withTenant 上下文(tenant_kv 表在 tenant_<userId> schema 内),
 * 但 activeProfileId 拿 db 直接查,所以测试要:
 * 1. 先创建租户 schema + 应用迁移(withTenant 替身)
 * 2. 写一条 tenant_kv
 * 3. 调 activeProfileId 读
 */

describe.skipIf(!isPgAvailable())("activeProfile(activeProfile.ts — 租户活跃档案指针)", () => {
  let client: import("pg").Client;
  const userId = "test-user-active-profile";
  const schema = tenantSchemaName(userId);

  beforeAll(async () => {
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
    process.env.DATABASE_URL = pgUrl();

    // 跑 tenant 迁移(确保 tenant_kv 表存在)
    const { withTenant } = await import("./tenantDb");
    await withTenant(userId, async () => {});

    // 清掉测试用 row
    await client.query(`DELETE FROM "${schema}".tenant_kv WHERE key = 'active_profile_id'`);
  });

  afterAll(async () => {
    await client.query(`DELETE FROM "${schema}".tenant_kv WHERE key = 'active_profile_id'`);
    await client.end();
    await resetPool();
  });

  it("无行 → null", async () => {
    const { activeProfileId } = await import("./activeProfile");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const tenantSchema = await import("./tenantSchema");
    await client.query(`SET search_path TO "${schema}"`);
    const db = drizzle(client, { schema: tenantSchema });
    const got = await activeProfileId(db);
    expect(got).toBeNull();
  });

  it("有行 → 返回 value", async () => {
    await client.query(
      `INSERT INTO "${schema}".tenant_kv(key, value) VALUES ($1, $2)`,
      ["active_profile_id", "p-A"],
    );

    const { activeProfileId } = await import("./activeProfile");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const tenantSchema = await import("./tenantSchema");
    await client.query(`SET search_path TO "${schema}"`);
    const db = drizzle(client, { schema: tenantSchema });
    const got = await activeProfileId(db);
    expect(got).toBe("p-A");
  });
});