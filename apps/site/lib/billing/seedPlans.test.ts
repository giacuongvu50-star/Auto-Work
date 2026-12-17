import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPgAvailable, newPgClient, pgUrl } from "@/lib/db/__tests__/setup";
import { resetPool } from "@/lib/db/client";

/**
 * seedPlans 集成测试:
 * - 跑一次后,PLANS_SEED 里的每个档位都落库 + 字段对齐(档位数量不写死)
 * - 跑两次后,plan 数量仍是 3(不重复);价格 / 配额更新后第 2 次 upsert 生效
 *
 * 本地无 Docker → skip(已知预期);CI 跑 testcontainers PG。
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("seedPlans(billing/seedPlans.ts)", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  it("首次 seed:落库档位与 PLANS_SEED 逐条对齐", async () => {
    // 清掉 plans 表,确保首次 seed
    await client.query("DELETE FROM plans");

    // 注册 hook 跑过 migrate,plans 表存在
    // 直接调 seedPlans
    const { seedPlans } = await import("./seedPlans");
    await seedPlans();

    const rows = await client.query<{
      id: string;
      display_name: string;
      price_cents: number;
      monthly_quota: { llm_flash_tokens: number; llm_pro_tokens: number };
      overage_policy: string;
      active: boolean;
    }>("SELECT id, display_name, price_cents, monthly_quota, overage_policy, active FROM plans ORDER BY price_cents");

    // **断言从 PLANS_SEED 派生,不再手抄一份档位清单** —— 原先写死了
    // free/pro/business 三条 + 各自的数字,2026-09-18 改成 5 档时整段就失效了。
    // 这里只校验「库里有的 = 种子里有的」以及逐字段一致,加档位不用改测试。
    const { PLANS_SEED } = await import("./plansData");
    const expected = [...PLANS_SEED].sort((a, b) => a.priceCents - b.priceCents);
    expect(rows.rows).toHaveLength(expected.length);
    for (const [i, want] of expected.entries()) {
      expect(rows.rows[i]).toMatchObject({
        id: want.id,
        display_name: want.displayName,
        price_cents: want.priceCents,
        overage_policy: want.overagePolicy,
        active: want.active,
      });
      expect(rows.rows[i].monthly_quota).toEqual(want.monthlyQuota);
    }
  });

  it("二次 seed:idempotent — 行数不变(不重复),updated_at 推进", async () => {
    const before = await client.query<{ id: string; updated_at: Date }>(
      "SELECT id, updated_at FROM plans WHERE id = 'pro'",
    );
    const beforeUpdatedAt = before.rows[0].updated_at;

    // 间隔 > 1ms 让 updated_at 推进(timestamptz 精度)
    await new Promise((r) => setTimeout(r, 20));

    const { seedPlans } = await import("./seedPlans");
    await seedPlans();

    // 行数从 PLANS_SEED 派生:幂等性的断言是「不新增」,不是「恰好 3 行」
    const { PLANS_SEED } = await import("./plansData");
    const after = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM plans");
    expect(after.rows[0].count).toBe(String(PLANS_SEED.length));

    const afterUpdatedAt = await client.query<{ updated_at: Date }>(
      "SELECT updated_at FROM plans WHERE id = 'pro'",
    );
    expect(afterUpdatedAt.rows[0].updated_at.getTime()).toBeGreaterThan(beforeUpdatedAt.getTime());
  });

  it("价格 / 配额更新后:第 2 次 seed 覆盖(idempotent + 实时生效)", async () => {
    // 模拟 Owner 调整 Pro 价:¥39 → ¥49(4900 cents)
    await client.query("UPDATE plans SET price_cents = 4900 WHERE id = 'pro'");

    // 重置 PLANS_SEED 的 Pro 价格(动态 import + module 缓存处理:drizzle-orm
    // 测试用 unique import 路径拿到最新常量,Node ESM 会缓存,这里走 import 顶层常量)
    // 实际场景:改 plansData.ts → 重启服务 → seedPlans() 拉新值覆盖 DB
    // 单元测试不能动态改文件,所以用 SQL UPDATE 后再 seed 验证:
    // seedPlans 应该把 Pro 价格再覆盖回 ¥39(因为 PLANS_SEED 写死的 3900)
    const { seedPlans } = await import("./seedPlans");
    await seedPlans();

    const rows = await client.query<{ id: string; price_cents: number }>(
      "SELECT id, price_cents FROM plans WHERE id = 'pro'",
    );
    expect(rows.rows[0].price_cents).toBe(3_900);
  });
});
