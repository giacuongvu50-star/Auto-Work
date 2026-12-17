import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { consumeQuota, QuotaExceededError, settleQuota } from "@/lib/billing/quota";
import { seedPlans } from "@/lib/billing/seedPlans";
import { sharedRateLimitGate } from "@/lib/api/sharedRateLimit";
import { withTenant } from "@/lib/db/tenantDb";
import { tenantQuotas, usageRecordsMirror } from "@/lib/db/tenantSchema";
import { cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";

(isPgAvailable() ? describe : describe.skip)("生产额度和共享限流", () => {
  beforeAll(async () => { await setupApiTests(); await seedPlans(); });
  beforeEach(async () => { await cleanDb(); });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(teardownApiTests);
  it("首次初始化也串行化：20 个并发请求只有 10 个获准；失败不留镜像，结算和退款幂等", async () => {
    const { userId } = await seedUser();
    await pg().query(`UPDATE plans SET monthly_quota = '{"llm_flash_tokens":100,"llm_pro_tokens":0}'::jsonb WHERE id='free'`);
    const input = { userId, tenantId: userId, quotaKind: "llm_flash" as const, model: "deepseek-v4-flash" as const,
      requestDedupeKey: "client-key", estimatedTokens: 10, promptTokens: 10, completionTokens: 0 };
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => consumeQuota(input)));
    const successful = results.flatMap(r => r.status === "fulfilled" ? [r.value] : []);
    expect(successful).toHaveLength(10);
    for (const result of results) if (result.status === "rejected") expect(result.reason).toBeInstanceOf(QuotaExceededError);
    const read = () => withTenant(userId, async db => ({ quotas: await db.select().from(tenantQuotas), mirrors: await db.select().from(usageRecordsMirror) }));
    const before = await read(); expect(before.quotas[0].usedValue).toBe(100); expect(before.mirrors).toHaveLength(10);
    const settle = (index: number, actualTokens: number) => settleQuota({ tenantId: userId, quotaKind: "llm_flash", ...successful[index], actualTokens });
    await Promise.all([settle(0, 5), settle(0, 5), settle(1, 0), settle(1, 0)]);
    expect((await read()).quotas[0].usedValue).toBe(85);
    expect((await consumeQuota({ ...input, promptTokens: 15 })).newUsedValue).toBe(100);
  });
  it("数据库限流在 40 个并发连接中严格只放行 7 次，哈希保存标识，存储失败拒绝放行", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const key = `security-budget-${Date.now()}`;
    const results = await Promise.all(Array.from({ length: 40 }, () => sharedRateLimitGate(key, 7, 60_000)));
    expect(results.filter(r => r === null)).toHaveLength(7);
    for (const response of results.filter(r => r !== null)) { expect(response.status).toBe(429); expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0); }
    const { rows } = await pg().query("SELECT key FROM security_rate_limits");
    expect(rows.some(r => r.key === key)).toBe(false);
    await pg().query("ALTER TABLE security_rate_limits RENAME TO security_rate_limits_offline");
    try { expect((await sharedRateLimitGate("offline", 1, 60_000))?.status).toBe(503); }
    finally { await pg().query("ALTER TABLE security_rate_limits_offline RENAME TO security_rate_limits"); }
  });
});
